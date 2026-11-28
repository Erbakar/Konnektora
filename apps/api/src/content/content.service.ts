import { notifyComment, notifyProfileMediaAdded } from "../notifications/activity-events";
import { publicName } from "../common/public-name";
import { visibleEventWhere } from "../common/event-visibility";
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { ReportTargetType, User } from "@prisma/client";
import { removeDurableUpload } from "../media-storage/durable-storage";
import { resolve } from "path";
import { PrismaService } from "../prisma/prisma.service";
import { CreateCommentDto, CreateMediaDto, CreateReactionDto, CreatePollDto, VotePollDto } from "./content.dto";
import { createPoll, deletePoll, pollSummaries, updatePoll, votePoll } from "./polls";

@Injectable()
export class ContentService {
  constructor(private readonly prisma: PrismaService) {}

  listMedia(targetType?: ReportTargetType, targetId?: string) {
    return this.prisma.mediaFile.findMany({
      where: { status: "active", contentType: targetType, contentId: targetId, NOT: { contentId: { startsWith: "pending:" } } },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
  }

  createMedia(input: CreateMediaDto, user: User) {
    return this.prisma.mediaFile.create({
      data: {
        url: input.url.trim(),
        type: input.type?.trim() || "image",
        contentType: input.contentType,
        contentId: input.contentId,
        uploadedBy: { connect: { id: user.id } }
      }
    });
  }

  async createContentMedia(targetType: ReportTargetType, targetId: string, user: User, url: string, type: "image" | "video") {
    const commentTypes = new Set<ReportTargetType>([ReportTargetType.tag_comment, ReportTargetType.event_comment, ReportTargetType.place_comment, ReportTargetType.comment_reply]);
    if (targetType !== ReportTargetType.event && targetType !== ReportTargetType.place && !commentTypes.has(targetType)) {
      throw new BadRequestException("Bu içerik türüne medya yüklenemez.");
    }
    if (targetType === ReportTargetType.event) {
      await this.ensureContentMediaManager(targetType, targetId, user);
    } else if (targetType === ReportTargetType.place) {
      await this.ensureContentMediaManager(targetType, targetId, user);
    } else {
      const comment = await this.prisma.contentComment.findUnique({ where: { id: targetId }, select: { authorId: true, status: true } });
      if (!comment || comment.status !== "active") throw new NotFoundException("Yorum bulunamadı.");
      if (comment.authorId !== user.id && !["admin", "super_admin"].includes(user.role)) throw new ForbiddenException("Bu yoruma medya yükleme yetkiniz yok.");
    }
    const count = await this.prisma.mediaFile.count({ where: { contentType: targetType, contentId: targetId, status: "active" } });
    const limit = commentTypes.has(targetType) ? 50 : 20;
    if (count >= limit) throw new BadRequestException(`Bir içerikte en fazla ${limit} medya bulunabilir.`);
    const created = await this.prisma.mediaFile.create({ data: { url, type, contentType: targetType, contentId: targetId, uploadedById: user.id, sortOrder: count } });
    // Kapak/avatar boşsa ilk yüklenen fotoğraf mekân/etkinlik kartlarında avatar olur (07/11 #40).
    if (type === "image" && targetType === ReportTargetType.place) await this.prisma.place.updateMany({ where: { id: targetId, coverImageUrl: null }, data: { coverImageUrl: url } });
    if (type === "image" && targetType === ReportTargetType.event) await this.prisma.event.updateMany({ where: { id: targetId, coverImageUrl: null }, data: { coverImageUrl: url } });
    return created;
  }

  async createPendingEventMedia(batchId: string, user: User, url: string, type: "image" | "video") {
    if (!/^[0-9a-f-]{36}$/i.test(batchId)) throw new BadRequestException("Geçersiz medya yükleme oturumu.");
    const contentId = `pending:${user.id}:${batchId}`;
    const count = await this.prisma.mediaFile.count({ where: { contentType: ReportTargetType.event, contentId, uploadedById: user.id, status: "active" } });
    if (count >= 20) throw new BadRequestException("Bir etkinlikte en fazla 20 medya bulunabilir.");
    return this.prisma.mediaFile.create({ data: { url, type, contentType: ReportTargetType.event, contentId, uploadedById: user.id, sortOrder: count } });
  }

  async claimPendingEventMedia(eventId: string, batchId: string, user: User) {
    await this.ensureContentMediaManager(ReportTargetType.event, eventId, user);
    const contentId = `pending:${user.id}:${batchId}`;
    const [currentCount, pending] = await Promise.all([
      this.prisma.mediaFile.count({ where: { contentType: ReportTargetType.event, contentId: eventId, status: "active" } }),
      this.prisma.mediaFile.findMany({ where: { contentType: ReportTargetType.event, contentId, uploadedById: user.id, status: "active" }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
    ]);
    if (currentCount + pending.length > 20) throw new BadRequestException("Bir etkinlikte en fazla 20 medya bulunabilir.");
    if (!pending.length) return this.listMedia(ReportTargetType.event, eventId);
    await this.prisma.$transaction(pending.map((item, index) => this.prisma.mediaFile.update({ where: { id: item.id }, data: { contentId: eventId, sortOrder: currentCount + index } })));
    const firstImage = pending.find((item) => item.type === "image");
    if (currentCount === 0 && firstImage) await this.prisma.event.update({ where: { id: eventId }, data: { coverImageUrl: firstImage.url } });
    return this.listMedia(ReportTargetType.event, eventId);
  }

  async reorderContentMedia(targetType: ReportTargetType, targetId: string, mediaIds: string[], user: User) {
    if (targetType !== ReportTargetType.event && targetType !== ReportTargetType.place) throw new BadRequestException("Bu medya albümü sıralanamaz.");
    await this.ensureContentMediaManager(targetType, targetId, user);
    const current = await this.prisma.mediaFile.findMany({ where: { contentType: targetType, contentId: targetId, status: "active" }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
    if (mediaIds.length !== current.length || new Set(mediaIds).size !== mediaIds.length || current.some((item) => !mediaIds.includes(item.id))) throw new BadRequestException("Sıralama albümdeki tüm medyaları tam olarak bir kez içermelidir.");
    const first = current.find((item) => item.id === mediaIds[0]);
    if (first && first.type !== "image" && current.some(item => item.type === "image")) throw new BadRequestException("Albümün ilk medyası kapak olarak kullanılabilecek bir fotoğraf olmalıdır.");
    await this.prisma.$transaction([
      ...mediaIds.map((id, sortOrder) => this.prisma.mediaFile.update({ where: { id }, data: { sortOrder } })),
      ...(first?.type === "image" && targetType === ReportTargetType.event ? [this.prisma.event.update({ where: { id: targetId }, data: { coverImageUrl: first.url } })] : []),
      ...(first?.type === "image" && targetType === ReportTargetType.place ? [this.prisma.place.update({ where: { id: targetId }, data: { coverImageUrl: first.url } })] : []),
    ]);
    return this.listMedia(targetType, targetId);
  }

  async deleteContentMedia(targetType: ReportTargetType, targetId: string, mediaId: string, user: User) {
    const commentTypes: ReportTargetType[] = [ReportTargetType.tag_comment, ReportTargetType.event_comment, ReportTargetType.place_comment, ReportTargetType.comment_reply];
    if (commentTypes.includes(targetType)) {
      // İleti/yorum albümü: yalnız ileti sahibi veya yönetici silebilir (medya lightbox "Sil" aksiyonu).
      const comment = await this.prisma.contentComment.findUnique({ where: { id: targetId }, select: { authorId: true, status: true } });
      if (!comment || comment.status !== "active") throw new NotFoundException("Yorum bulunamadı.");
      if (comment.authorId !== user.id && !["admin", "super_admin"].includes(user.role)) throw new ForbiddenException("Bu medyayı silme yetkiniz yok.");
      const media = await this.prisma.mediaFile.findFirst({ where: { id: mediaId, contentId: targetId, contentType: { in: commentTypes }, status: "active" } });
      if (!media) throw new NotFoundException("Medya bulunamadı.");
      await this.prisma.mediaFile.update({ where: { id: mediaId }, data: { status: "deleted" } });
      if (media.url.startsWith("/uploads/")) await removeDurableUpload(resolve(process.cwd(), media.url.slice(1))).catch(() => undefined);
      return this.prisma.mediaFile.findMany({ where: { contentId: targetId, contentType: { in: commentTypes }, status: "active" }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
    }
    if (targetType !== ReportTargetType.event && targetType !== ReportTargetType.place) throw new BadRequestException("Bu medya albümünden silme yapılamaz.");
    await this.ensureContentMediaManager(targetType, targetId, user);
    const media = await this.prisma.mediaFile.findFirst({ where: { id: mediaId, contentType: targetType, contentId: targetId, status: "active" } });
    if (!media) throw new NotFoundException("Medya bulunamadı.");
    const remaining = await this.prisma.mediaFile.findMany({ where: { contentType: targetType, contentId: targetId, status: "active", id: { not: mediaId } }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
    const nextCover = remaining.find((item) => item.type === "image")?.url ?? null;
    await this.prisma.$transaction([
      this.prisma.mediaFile.update({ where: { id: mediaId }, data: { status: "deleted" } }),
      ...remaining.map((item, sortOrder) => this.prisma.mediaFile.update({ where: { id: item.id }, data: { sortOrder } })),
      ...(media.sortOrder === 0 && targetType === ReportTargetType.event ? [this.prisma.event.update({ where: { id: targetId }, data: { coverImageUrl: nextCover } })] : []),
      ...(media.sortOrder === 0 && targetType === ReportTargetType.place ? [this.prisma.place.update({ where: { id: targetId }, data: { coverImageUrl: nextCover } })] : []),
    ]);
    // 17/10 #29: kopyalanan etkinlikler kaynak etkinliğin dosyalarını paylaşır; başka albümde kullanılan dosya silinmez.
    const sharedElsewhere = await this.prisma.mediaFile.count({ where: { url: media.url, status: "active", id: { not: mediaId } } });
    if (media.url.startsWith("/uploads/") && !sharedElsewhere) await removeDurableUpload(resolve(process.cwd(), media.url.slice(1))).catch(() => undefined);
    return this.listMedia(targetType, targetId);
  }

  /** 23/11 #58: albümü yönetme yetkisi olan kişi için düzenlenebilir medyayı döndürür (ileti sahibi, etkinlik/mekân yöneticisi, profil sahibi). */
  private async editableMedia(targetType: ReportTargetType, targetId: string, mediaId: string, user: User) {
    const commentTypes: ReportTargetType[] = [ReportTargetType.tag_comment, ReportTargetType.event_comment, ReportTargetType.place_comment, ReportTargetType.comment_reply];
    if (commentTypes.includes(targetType)) {
      const comment = await this.prisma.contentComment.findUnique({ where: { id: targetId }, select: { authorId: true, status: true } });
      if (!comment || comment.status !== "active") throw new NotFoundException("Yorum bulunamadı.");
      if (comment.authorId !== user.id && !["admin", "super_admin"].includes(user.role)) throw new ForbiddenException("Bu medyayı düzenleme yetkiniz yok.");
    } else if (targetType === ReportTargetType.event || targetType === ReportTargetType.place) {
      await this.ensureContentMediaManager(targetType, targetId, user);
    } else if (targetType === ReportTargetType.user) {
      if (targetId !== user.id && !["admin", "super_admin"].includes(user.role)) throw new ForbiddenException("Bu medyayı düzenleme yetkiniz yok.");
    } else throw new BadRequestException("Bu medya düzenlenemez.");
    const media = await this.prisma.mediaFile.findFirst({ where: { id: mediaId, contentId: targetId, ...(commentTypes.includes(targetType) ? { contentType: { in: commentTypes } } : { contentType: targetType }), status: "active" } });
    if (!media) throw new NotFoundException("Medya bulunamadı.");
    return media;
  }

  async updateMediaCaption(targetType: ReportTargetType, targetId: string, mediaId: string, caption: string, user: User) {
    await this.editableMedia(targetType, targetId, mediaId, user);
    const text = caption.trim().slice(0, 30);
    return this.prisma.mediaFile.update({ where: { id: mediaId }, data: { caption: text || null } });
  }

  /** 23/11 #58: "Sağa döndür" / "Resmi kırp" sonucu tarayıcıda üretilen yeni görsel eski dosyanın yerine geçer. */
  async replaceMediaFile(targetType: ReportTargetType, targetId: string, mediaId: string, url: string, user: User) {
    const media = await this.editableMedia(targetType, targetId, mediaId, user);
    if (media.type !== "image") throw new BadRequestException("Yalnız resimler döndürülebilir veya kırpılabilir.");
    const updated = await this.prisma.mediaFile.update({ where: { id: mediaId }, data: { url } });
    if (targetType === ReportTargetType.event) await this.prisma.event.updateMany({ where: { id: targetId, coverImageUrl: media.url }, data: { coverImageUrl: url } });
    if (targetType === ReportTargetType.place) await this.prisma.place.updateMany({ where: { id: targetId, coverImageUrl: media.url }, data: { coverImageUrl: url } });
    if (media.url.startsWith("/uploads/")) await removeDurableUpload(resolve(process.cwd(), media.url.slice(1))).catch(() => undefined);
    return updated;
  }

  private async ensureContentMediaManager(targetType: "event" | "place", targetId: string, user: User) {
    if (["admin", "super_admin", "curator"].includes(user.role)) return;
    if (targetType === ReportTargetType.event) {
      const event = await this.prisma.event.findUnique({ where: { id: targetId }, select: { createdById: true } });
      if (!event) throw new NotFoundException("Etkinlik bulunamadı.");
      if (event.createdById === user.id) return;
      const manager = await this.prisma.eventParticipant.findFirst({ where: { eventId: targetId, userId: user.id, status: { in: ["accepted", "attended", "not_attending"] }, role: { in: ["organizer", "manager"] } }, select: { id: true } });
      if (manager) return;
      throw new ForbiddenException("Bu etkinliğin medya albümünü yönetme yetkiniz yok.");
    }
    const place = await this.prisma.place.findUnique({ where: { id: targetId }, select: { createdById: true } });
    if (!place) throw new NotFoundException("Mekân bulunamadı.");
    if (place.createdById === user.id) return;
    const manager = await this.prisma.placeMember.findFirst({ where: { placeId: targetId, userId: user.id, status: "accepted", role: { in: ["organizer", "manager"] } }, select: { placeId: true } });
    if (manager) return;
    throw new ForbiddenException("Bu mekânın medya albümünü yönetme yetkiniz yok.");
  }

  listProfileMedia(userId: string) {
    return this.prisma.mediaFile.findMany({
      where: { uploadedById: userId, contentType: ReportTargetType.user, contentId: userId, status: "active" },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }]
    });
  }

  async createProfileMedia(userId: string, url: string, type: "image" | "video") {
    const current = await this.listProfileMedia(userId);
    if (current.length >= 50) throw new BadRequestException("Profil albümünde en fazla 50 medya bulunabilir.");
    if (!current.some((item) => item.type === "image") && type !== "image") {
      throw new BadRequestException("Profil albümündeki ilk medya bir fotoğraf olmalıdır.");
    }
    const isFirst = current.length === 0;
    const insertOrder = isFirst ? 0 : 1;
    const created = await this.prisma.$transaction(async (tx) => {
      if (!isFirst) {
        await tx.mediaFile.updateMany({
          where: { uploadedById: userId, contentType: ReportTargetType.user, contentId: userId, status: "active", sortOrder: { gte: insertOrder } },
          data: { sortOrder: { increment: 1 } }
        });
      }
      return tx.mediaFile.create({
        data: {
          url,
          type,
          contentType: ReportTargetType.user,
          contentId: userId,
          uploadedById: userId,
          sortOrder: insertOrder,
          isProfilePicture: isFirst
        }
      });
    });
    // Bildirimi açık kullanıcılara bildirim ve akış kartı için kayıt (07/11 #23, #24).
    await notifyProfileMediaAdded(this.prisma, userId, created.createdAt).catch(() => undefined);
    return created;
  }

  async makeProfilePicture(userId: string, mediaId: string) {
    const media = await this.getOwnedProfileMedia(userId, mediaId);
    if (media.type !== "image") throw new BadRequestException("Yalnız fotoğraflar profil resmi yapılabilir.");
    await this.prisma.$transaction([
      this.prisma.mediaFile.updateMany({
        where: { uploadedById: userId, contentType: ReportTargetType.user, contentId: userId },
        data: { isProfilePicture: false, sortOrder: { increment: 1 } }
      }),
      this.prisma.mediaFile.update({ where: { id: mediaId }, data: { isProfilePicture: true, sortOrder: 0 } })
    ]);
    return this.listProfileMedia(userId);
  }

  async reorderProfileMedia(userId: string, mediaIds: string[]) {
    const current = await this.listProfileMedia(userId);
    if (mediaIds.length !== current.length || new Set(mediaIds).size !== mediaIds.length || current.some((item) => !mediaIds.includes(item.id))) {
      throw new BadRequestException("Sıralama albümdeki tüm medyaları tam olarak bir kez içermelidir.");
    }
    const profilePicture = current.find((item) => item.isProfilePicture);
    if (profilePicture && mediaIds[0] !== profilePicture.id) {
      throw new BadRequestException("Profil resmi albümün ilk sırasında kalmalıdır.");
    }
    await this.prisma.$transaction(mediaIds.map((id, sortOrder) => this.prisma.mediaFile.update({ where: { id }, data: { sortOrder } })));
    return this.listProfileMedia(userId);
  }

  async deleteProfileMedia(userId: string, mediaId: string) {
    const media = await this.getOwnedProfileMedia(userId, mediaId);
    const current = await this.listProfileMedia(userId);
    const images = current.filter((item) => item.type === "image");
    if (media.type === "image" && images.length === 1) {
      throw new BadRequestException("En az 1 profil resminizin olması zorunludur. Yeni bir resim yükledikten sonra bu görseli silebilirsiniz.");
    }
    const nextProfilePicture = media.isProfilePicture ? images.find((item) => item.id !== media.id) : undefined;
    await this.prisma.$transaction([
      this.prisma.mediaFile.update({ where: { id: mediaId }, data: { status: "deleted", isProfilePicture: false } }),
      ...(nextProfilePicture
        ? [this.prisma.mediaFile.update({ where: { id: nextProfilePicture.id }, data: { isProfilePicture: true, sortOrder: 0 } })]
        : [])
    ]);
    if (media.url.startsWith("/uploads/")) {
      await removeDurableUpload(resolve(process.cwd(), media.url.slice(1))).catch(() => undefined);
    }
    return this.listProfileMedia(userId);
  }

  private async getOwnedProfileMedia(userId: string, mediaId: string) {
    const media = await this.prisma.mediaFile.findUnique({ where: { id: mediaId } });
    if (!media || media.contentType !== ReportTargetType.user || media.contentId !== userId || media.status !== "active") {
      throw new NotFoundException("Profil medyası bulunamadı.");
    }
    if (media.uploadedById !== userId) throw new ForbiddenException("Bu medya üzerinde işlem yetkiniz yok.");
    return media;
  }

  /** 17/10 #14: gizli etkinliklerin gönderi ve medya albümü yalnız etkinliği görebilenlere açılır. */
  async canViewEvent(eventId: string, viewer?: string | { id: string; role?: string | null } | null) {
    const hiddenAccess = await visibleEventWhere(this.prisma, viewer);
    if (!Object.keys(hiddenAccess).length) return true;
    return !(await this.prisma.event.count({ where: { id: eventId, visibility: "hidden", NOT: hiddenAccess } }));
  }

  async listComments(targetType: ReportTargetType, targetId: string, viewerId?: string) {
    // 17/10 #14: gizli etkinliğin gönderileri, etkinliği göremeyenlere dönmez.
    if (targetType === ReportTargetType.event && !(await this.canViewEvent(targetId, viewerId))) return [];
    const comments = await this.prisma.contentComment.findMany({
      where: { status: "active", targetType, targetId, parentId: null },
      orderBy: [{ createdAt: "desc" }],
      include: {
        author: { select: { id: true, email: true, name: true, username: true, accountType: true, companyName: true, privacySettings: { select: { profileNameAudience: true } }, role: true, status: true, uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 } } },
        replies: {
          where: { status: "active" },
          orderBy: [{ createdAt: "asc" }],
          include: { author: { select: { id: true, email: true, name: true, username: true, accountType: true, companyName: true, privacySettings: { select: { profileNameAudience: true } }, role: true, status: true, uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 } } } }
        }
      }
    });
    const commentIds = comments.flatMap((comment) => [comment.id, ...comment.replies.map((reply) => reply.id)]);
    const media = commentIds.length ? await this.prisma.mediaFile.findMany({ where: { contentId: { in: commentIds }, contentType: { in: ["tag_comment", "event_comment", "place_comment", "comment_reply"] }, status: "active" }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }) : [];
    const reactions = viewerId && commentIds.length ? await this.prisma.contentReaction.findMany({ where: { userId: viewerId, targetId: { in: commentIds }, targetType: ReportTargetType.comment_reply, reaction: "like" }, select: { targetId: true } }) : [];
    const likedIds = new Set(reactions.map((reaction) => reaction.targetId));
    const mediaByComment = new Map<string, typeof media>();
    for (const item of media) mediaByComment.set(item.contentId, [...(mediaByComment.get(item.contentId) ?? []), item]);
    const polls = targetType === "event" || targetType === "place" ? await pollSummaries(this.prisma, comments.map((comment) => comment.id), viewerId) : new Map<string, unknown>();
    const present = (comment: any): any => ({ ...comment, poll: polls.get(comment.id) ?? null, liked: likedIds.has(comment.id), media: mediaByComment.get(comment.id) ?? [], author: comment.author ? { ...comment.author, name: publicName(comment.author), privacySettings: undefined, avatarUrl: comment.author.uploadedMedia?.[0]?.url ?? null, uploadedMedia: undefined } : null, replies: comment.replies?.map(present) });
    return comments.map(present);
  }

  createPoll(commentId: string, input: CreatePollDto, user: User) {
    return createPoll(this.prisma, commentId, input, user);
  }

  updatePoll(commentId: string, input: CreatePollDto, user: User) {
    return updatePoll(this.prisma, commentId, input, user);
  }

  deletePoll(commentId: string, user: User) {
    return deletePoll(this.prisma, commentId, user);
  }

  votePoll(pollId: string, input: VotePollDto, user: User) {
    return votePoll(this.prisma, pollId, input, user);
  }

  async createComment(input: CreateCommentDto, user: User) {
    if (input.parentId) {
      const parent = await this.prisma.contentComment.findUnique({ where: { id: input.parentId } });
      if (!parent || parent.status !== "active" || parent.parentId || parent.targetType !== input.targetType || parent.targetId !== input.targetId) throw new BadRequestException("Yalnız aynı gönderiye birinci düzey yorum ekleyebilirsiniz.");
    }
    const comment = await this.prisma.contentComment.create({
      data: {
        targetType: input.targetType,
        targetId: input.targetId,
        parent: input.parentId ? { connect: { id: input.parentId } } : undefined,
        author: { connect: { id: user.id } },
        body: input.body.trim().replace(/\n{3,}/g, "\n\n")
      }
    });
    await notifyComment(this.prisma, comment);
    return comment;
  }

  async updateComment(id: string, body: string, user: User) {
    const comment = await this.prisma.contentComment.findUnique({ where: { id } });
    if (!comment || comment.status !== "active") throw new NotFoundException("Yorum bulunamadı.");
    if (comment.authorId !== user.id && !["admin", "super_admin"].includes(user.role)) throw new ForbiddenException("Bu yorumu düzenleyemezsiniz.");
    const text = body.trim().replace(/\n{3,}/g, "\n\n");
    // 28/11 #2, #3: metni boşaltılan gönderi yalnız medyası ya da anketi varsa kaydedilir.
    if (!text) {
      const [media, poll] = await Promise.all([
        this.prisma.mediaFile.count({ where: { contentId: id, contentType: { in: ["event_comment", "place_comment", "tag_comment", "comment_reply"] }, status: "active" } }),
        this.prisma.contentPoll.count({ where: { commentId: id } }),
      ]);
      if (!media && !poll) throw new BadRequestException("Gönderi metni boş olamaz.");
    }
    return this.prisma.contentComment.update({ where: { id }, data: { body: text } });
  }

  async deleteComment(id: string, user: User) {
    const comment = await this.prisma.contentComment.findUnique({ where: { id } });
    if (!comment || comment.status !== "active") throw new NotFoundException("Yorum bulunamadı.");
    let manager = false;
    if (comment.targetType === ReportTargetType.event) manager = Boolean(await this.prisma.event.findFirst({ where: { id: comment.targetId, createdById: user.id }, select: { id: true } }));
    if (comment.targetType === ReportTargetType.place) manager = Boolean(await this.prisma.place.findFirst({ where: { id: comment.targetId, createdById: user.id }, select: { id: true } }));
    if (comment.authorId !== user.id && !manager && !["admin", "super_admin"].includes(user.role)) throw new ForbiddenException("Bu yorumu silemezsiniz.");
    await this.prisma.contentComment.update({ where: { id }, data: { status: "deleted" } });
    return { ok: true };
  }

  async toggleCommentLike(id: string, user: User) {
    const comment = await this.prisma.contentComment.findUnique({ where: { id }, select: { id: true } });
    if (!comment) throw new NotFoundException("Yorum bulunamadı.");
    const key = { targetType: ReportTargetType.comment_reply, targetId: id, userId: user.id, reaction: "like" };
    const existing = await this.prisma.contentReaction.findUnique({ where: { targetType_targetId_userId_reaction: key } });
    await this.prisma.$transaction(existing
      ? [this.prisma.contentReaction.delete({ where: { id: existing.id } }), this.prisma.contentComment.update({ where: { id }, data: { likeCount: { decrement: 1 } } })]
      : [this.prisma.contentReaction.create({ data: key }), this.prisma.contentComment.update({ where: { id }, data: { likeCount: { increment: 1 } } })]);
    return { liked: !existing };
  }

  async createReaction(input: CreateReactionDto, user: User) {
    if (input.reaction.startsWith("rating_")) {
      if (!["event", "place"].includes(input.targetType)) throw new BadRequestException("Puanlama yalnız etkinlik ve mekânlar için kullanılabilir.");
      if (!/^rating_[1-5]$/.test(input.reaction)) throw new BadRequestException("Puan 1 ile 5 arasında olmalıdır.");
      const targetExists = input.targetType === ReportTargetType.event
        ? await this.prisma.event.findUnique({ where: { id: input.targetId }, select: { id: true } })
        : await this.prisma.place.findUnique({ where: { id: input.targetId }, select: { id: true } });
      if (!targetExists) throw new NotFoundException(input.targetType === ReportTargetType.event ? "Etkinlik bulunamadı." : "Mekân bulunamadı.");
      await this.prisma.$transaction([
        this.prisma.contentReaction.deleteMany({
          where: { targetType: input.targetType, targetId: input.targetId, userId: user.id, reaction: { startsWith: "rating_" } },
        }),
        this.prisma.contentReaction.create({
          data: { targetType: input.targetType, targetId: input.targetId, user: { connect: { id: user.id } }, reaction: input.reaction },
        }),
      ]);
      return { targetType: input.targetType, targetId: input.targetId, reaction: input.reaction };
    }
    return this.prisma.contentReaction.upsert({
      where: {
        targetType_targetId_userId_reaction: {
          targetType: input.targetType,
          targetId: input.targetId,
          userId: user.id,
          reaction: input.reaction
        }
      },
      create: {
        targetType: input.targetType,
        targetId: input.targetId,
        user: { connect: { id: user.id } },
        reaction: input.reaction
      },
      update: {}
    });
  }

  createView(targetType: ReportTargetType, targetId: string, user?: User, source?: string, referrer?: string, kind = "detail") {
    if (!new Set(["detail", "impression"]).has(kind)) throw new BadRequestException("Geçersiz görüntülenme türü.");
    return this.prisma.contentView.create({
      data: {
        targetType,
        targetId,
        kind,
        source: source?.trim().slice(0, 80) || null,
        referrer: referrer?.trim().slice(0, 500) || null,
        user: user ? { connect: { id: user.id } } : undefined
      }
    });
  }

  createShare(targetType: ReportTargetType, targetId: string, channel: string, user?: User) {
    const normalizedChannel = channel.trim().toLocaleLowerCase("en-US").replace(/[^a-z0-9_-]+/g, "_").slice(0, 40);
    if (!normalizedChannel) throw new BadRequestException("Paylaşım kanalı gereklidir.");
    return this.prisma.contentShare.create({ data: { targetType, targetId, channel: normalizedChannel, user: user ? { connect: { id: user.id } } : undefined } });
  }

  createAction(targetType: ReportTargetType, targetId: string, action: string, user?: User) {
    const normalizedAction = action.trim().toLocaleLowerCase("en-US").replace(/[^a-z0-9_-]+/g, "_").slice(0, 40);
    if (!normalizedAction) throw new BadRequestException("Etkileşim türü gereklidir.");
    return this.prisma.contentAction.create({ data: { targetType, targetId, action: normalizedAction, user: user ? { connect: { id: user.id } } : undefined } });
  }

}
