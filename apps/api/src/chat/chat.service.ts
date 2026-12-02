import { checkConversationQuota } from "./conversation-quota";
import { publicName } from "../common/public-name";
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { Prisma, PrivateMessage, User, UserStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { NotificationsService } from "../notifications/notifications.service";
import { ConversationMessagesQueryDto, ConversationPreferenceDto, EditPrivateMessageDto, MessageReactionDto, SendPrivateMessageDto } from "./chat.dto";
import { audienceAllows } from "../common/privacy-context";
import { readFile } from "fs/promises";
import { resolve } from "path";
import { attachSharedContent, resolveShareTarget } from "./shared-content";
import { isVoiceMimeType, parseAudioPeaks, voiceMessageMaxMs } from "./voice-message";
import { transcriptionNotConfiguredMessage, VoiceTranscriptionService } from "./voice-transcription.service";

const peerSelect = {
  id: true,
  name: true,
  privacySettings: { select: { profileNameAudience: true } },
  accountType: true,
  companyName: true,
  username: true,
  status: true,
  uploadedMedia: {
    where: { contentType: "user", status: "active", isProfilePicture: true },
    select: { url: true },
    orderBy: { sortOrder: "asc" },
    take: 1,
  },
} as const;

type ConversationPeer = {
  id: string;
  name: string;
  username: string | null;
  status: UserStatus;
  avatarUrl: string | null;
};

function toConversationPeer(peer: { id: string; name: string; username: string | null; status: UserStatus; privacySettings?: { profileNameAudience: string } | null; accountType?: string; companyName?: string | null; uploadedMedia?: Array<{ url: string }> }): ConversationPeer {
  return {
    id: peer.id,
    name: publicName(peer),
    username: peer.username,
    status: peer.status,
    avatarUrl: peer.uploadedMedia?.[0]?.url ?? null,
  };
}

@Injectable()
export class ChatService {
  private readonly typing = new Map<string, number>();
  constructor(private readonly prisma: PrismaService, private readonly notifications: NotificationsService, private readonly transcription?: VoiceTranscriptionService) {}

  async listConversations(userId: string) {
    const [messages, blocks, preferences] = await Promise.all([
      this.prisma.privateMessage.findMany({
        where: { status: "active", OR: [{ senderId: userId }, { recipientId: userId }] },
        orderBy: { createdAt: "desc" },
        take: 2000,
        include: { sender: { select: peerSelect }, recipient: { select: peerSelect } }
      }),
      this.prisma.userBlock.findMany({
        where: { targetType: "user", OR: [{ userId }, { targetId: userId }] },
        select: { userId: true, targetId: true }
      }),
      this.prisma.conversationPreference.findMany({ where: { userId } })
    ]);
    const blockedIds = new Set(blocks.map((block) => block.userId === userId ? block.targetId : block.userId));
    const preferenceMap = new Map(preferences.map((item) => [item.peerId, item]));
    const conversations = new Map<string, { peer: ConversationPeer; lastMessage: PrivateMessage; unreadCount: number }>();
    for (const message of messages) {
      const rawPeer = message.senderId === userId ? message.recipient : message.sender;
      if (!rawPeer || blockedIds.has(rawPeer.id) || rawPeer.status !== UserStatus.active) continue;
      const peer = toConversationPeer(rawPeer);
      const hiddenBefore = preferenceMap.get(peer.id)?.hiddenBefore;
      if (hiddenBefore && message.createdAt <= hiddenBefore) continue;
      const current = conversations.get(peer.id);
      const unread = message.recipientId === userId && !message.readAt ? 1 : 0;
      if (current) current.unreadCount += unread;
      else conversations.set(peer.id, { peer, lastMessage: this.stripRelations(message), unreadCount: unread });
    }
    const items = [...conversations.values()].map((item) => ({ ...item, preference: preferenceMap.get(item.peer.id) ?? { pinned: false, muted: false, archived: false } }))
      .sort((left, right) => Number(right.preference.pinned) - Number(left.preference.pinned) || new Date(right.lastMessage.createdAt).getTime() - new Date(left.lastMessage.createdAt).getTime());
    return { items, totalUnread: items.reduce((sum, item) => sum + item.unreadCount, 0) };
  }

  async listMessages(userId: string, peerId: string, query: ConversationMessagesQueryDto) {
    await this.ensureConversationVisible(userId, peerId);
    const preference = await this.prisma.conversationPreference.findUnique({ where: { userId_peerId: { userId, peerId } }, select: { hiddenBefore: true } });
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    const where = {
      status: "active",
      OR: [
        { senderId: userId, recipientId: peerId },
        { senderId: peerId, recipientId: userId }
      ],
      ...(preference?.hiddenBefore ? { createdAt: { gt: preference.hiddenBefore } } : {})
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.privateMessage.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (page - 1) * pageSize, take: pageSize, include: { replyTo: { select: { id: true, body: true, senderId: true, status: true } }, reactions: { select: { emoji: true, userId: true } } } }),
      this.prisma.privateMessage.count({ where })
    ]);
    // 28/11 #43: paylaşılan içerik kartları güncel hâliyle eklenir.
    return { items: await attachSharedContent(this.prisma, items.reverse()), total, page, pageSize, hasNextPage: page * pageSize < total };
  }

  async send(sender: User, input: SendPrivateMessageDto, file?: Express.Multer.File) {
    if (!input.body.trim() && !file && !input.sharedId) throw new BadRequestException("Mesaj veya medya dosyası gerekli.");
    if (Boolean(input.sharedType) !== Boolean(input.sharedId)) throw new BadRequestException("Paylaşılan içerik türü ve kimliği birlikte gönderilmelidir.");
    // 28/11 #15: sesli mesajın süresi ve dalga formu dosyayla birlikte saklanır.
    const voice = isVoiceMimeType(file?.mimetype);
    if ((input.audioDurationMs !== undefined || input.audioPeaks) && !voice) throw new BadRequestException("Ses süresi ve dalga formu yalnız sesli mesajla gönderilebilir.");
    if (voice && (input.audioDurationMs ?? 0) > voiceMessageMaxMs + 1_000) throw new BadRequestException("Sesli mesaj en fazla 10 dakika olabilir.");
    const peaks = voice ? parseAudioPeaks(input.audioPeaks) : undefined;
    if (sender.id === input.recipientId) throw new BadRequestException("Kullanıcı kendisine mesaj gönderemez.");
    const recipient = await this.prisma.user.findUnique({ where: { id: input.recipientId }, select: peerSelect });
    if (!recipient || recipient.status !== UserStatus.active) throw new NotFoundException("Alıcı bulunamadı.");
    await this.ensureMessagingAllowed(sender.id, recipient.id);
    if (input.replyToId) {
      const reply = await this.prisma.privateMessage.findFirst({ where: { id: input.replyToId, status: "active", OR: [{ senderId: sender.id, recipientId: recipient.id }, { senderId: recipient.id, recipientId: sender.id }] }, select: { id: true } });
      if (!reply) throw new BadRequestException("Yanıtlanan mesaj bu konuşmada bulunamadı.");
    }
    const shared = input.sharedType && input.sharedId ? await resolveShareTarget(this.prisma, input.sharedType, input.sharedId) : null;
    const message = await this.prisma.$transaction(async (tx) => {
      await checkConversationQuota(tx, sender, recipient.id);
      const message = await tx.privateMessage.create({
        data: { senderId: sender.id, recipientId: recipient.id, body: input.body.trim(), replyToId: input.replyToId, attachmentUrl: file ? `/uploads/${file.filename}` : undefined, attachmentType: file?.mimetype, attachmentName: file?.originalname, attachmentSize: file?.size, attachmentDurationMs: voice ? input.audioDurationMs ?? null : undefined, attachmentPeaks: peaks, sharedContentType: shared?.type, sharedContentId: shared?.id }
      });
      return message;
    });
    await this.notifications.dispatch({
      userId: recipient.id,
      topic: "private_message",
      type: "private_message",
      title: `${sender.username ? `@${sender.username}` : "Bir üye"} sana mesaj gönderdi`,
      body: input.body.trim().slice(0, 160) || (voice ? "Sesli mesaj gönderdi" : shared ? "Bir içerik paylaştı" : "Medya gönderdi"),
      targetType: "user",
      targetId: sender.id
    });
    return message;
  }

  /**
   * Mesaj metninde arar. 28/11 #18: mesajlaşılan kişinin kullanıcı adı, bireysel hesapta (izleyicinin görme yetkisi
   * varsa) ad soyadı, kurumsal hesapta marka adı da eşleşir; eşleşen her kişi için konuşmanın son mesajı en üstte döner.
   */
  async search(userId: string, query: string) {
    const term = query.trim();
    if (term.length < 2) return [];
    const contains = { contains: term, mode: "insensitive" as const };
    const peerMatch = { status: UserStatus.active, OR: [{ username: contains }, { accountType: "corporate" as const, companyName: contains }, { accountType: { not: "corporate" as const }, name: contains }] };
    const [items, peerItems] = await Promise.all([
      this.prisma.privateMessage.findMany({ where: { status: "active", body: contains, OR: [{ senderId: userId }, { recipientId: userId }] }, orderBy: { createdAt: "desc" }, take: 50, include: { sender: { select: peerSelect }, recipient: { select: peerSelect } } }),
      this.prisma.privateMessage.findMany({ where: { status: "active", OR: [{ senderId: userId, recipient: peerMatch }, { recipientId: userId, sender: peerMatch }] }, orderBy: { createdAt: "desc" }, take: 500, include: { sender: { select: peerSelect }, recipient: { select: peerSelect } } }),
    ]);
    const lowered = term.toLocaleLowerCase("tr-TR");
    const has = (value?: string | null) => Boolean(value && value.toLocaleLowerCase("tr-TR").includes(lowered));
    const seenPeers = new Set<string>();
    const peerResults = peerItems.filter((message) => {
      const peer = message.senderId === userId ? message.recipient : message.sender;
      if (!peer || seenPeers.has(peer.id)) return false;
      const matches = has(peer.username)
        || (peer.accountType === "corporate" ? has(peer.companyName) : has(peer.name) && audienceAllows(peer.id, peer.privacySettings?.profileNameAudience ?? "everybody"));
      if (matches) seenPeers.add(peer.id);
      return matches;
    });
    const resultIds = new Set(peerResults.map((message) => message.id));
    return [...peerResults, ...items.filter((message) => !resultIds.has(message.id))].map((message) => {
      const peer = message.senderId === userId ? message.recipient : message.sender;
      return {
        ...this.stripRelations(message),
        peer: peer ? toConversationPeer(peer) : null,
        matchedBy: resultIds.has(message.id) ? "peer" as const : "body" as const,
      };
    });
  }

  async edit(userId: string, id: string, input: EditPrivateMessageDto) {
    const message = await this.prisma.privateMessage.findUnique({ where: { id } });
    if (!message || message.status !== "active") throw new NotFoundException("Mesaj bulunamadı.");
    if (message.senderId !== userId) throw new ForbiddenException("Yalnız kendi mesajınızı düzenleyebilirsiniz.");
    if (Date.now() - message.createdAt.getTime() >= 30 * 60_000) throw new BadRequestException("Mesajlar yalnız ilk 30 dakika düzenlenebilir.");
    // 28/11 #5: düzenlemede mesajın medyası kaldırılabilir; metin ancak geriye medya ya da paylaşılan içerik kalıyorsa boş olabilir.
    const removeAttachment = Boolean(input.removeAttachment && message.attachmentUrl);
    if (!input.body.trim() && (removeAttachment || !message.attachmentUrl) && !message.sharedContentId) throw new BadRequestException("Mesaj metni boş olamaz.");
    const attachmentReset = removeAttachment ? { attachmentUrl: null, attachmentType: null, attachmentName: null, attachmentSize: null, attachmentDurationMs: null, attachmentPeaks: Prisma.DbNull, transcript: null } : {};
    return this.prisma.privateMessage.update({ where: { id }, data: { body: input.body.trim(), editedAt: new Date(), ...attachmentReset }, include: { replyTo: { select: { id: true, body: true, senderId: true, status: true } }, reactions: { select: { emoji: true, userId: true } } } });
  }

  async remove(userId: string, id: string) {
    const message = await this.prisma.privateMessage.findUnique({ where: { id } });
    if (!message || message.status !== "active") throw new NotFoundException("Mesaj bulunamadı.");
    if (message.senderId !== userId) throw new ForbiddenException("Yalnız kendi mesajınızı silebilirsiniz.");
    return this.prisma.privateMessage.update({ where: { id }, data: { status: "deleted", body: "Bu mesaj silindi", attachmentUrl: null, attachmentType: null, attachmentName: null, attachmentSize: null, attachmentDurationMs: null, attachmentPeaks: Prisma.DbNull, transcript: null, sharedContentType: null, sharedContentId: null, deletedAt: new Date() } });
  }

  /** 28/11 #15.2.5: konuşmanın iki tarafı da sesli mesajı yazıya dönüştürebilir; sonuç saklanır ve yeniden kullanılır. */
  async transcribe(userId: string, id: string) {
    const message = await this.prisma.privateMessage.findFirst({ where: { id, status: "active", OR: [{ senderId: userId }, { recipientId: userId }] } });
    if (!message) throw new NotFoundException("Mesaj bulunamadı.");
    if (!isVoiceMimeType(message.attachmentType) || !message.attachmentUrl) throw new BadRequestException("Yalnız sesli mesajlar yazıya dönüştürülebilir.");
    if (message.transcript !== null) return { id: message.id, transcript: message.transcript };
    if (!this.transcription?.configured) throw new ServiceUnavailableException(transcriptionNotConfiguredMessage);
    const filename = message.attachmentUrl.split("/").pop() ?? "";
    const stored = await this.prisma.storedUpload.findUnique({ where: { filename }, select: { bytes: true, mimeType: true } });
    const bytes = stored ? Buffer.from(stored.bytes) : await readFile(resolve(process.cwd(), "uploads", filename)).catch(() => null);
    if (!bytes) throw new NotFoundException("Ses kaydı bulunamadı.");
    const transcript = await this.transcription.transcribe({ bytes, mimeType: stored?.mimeType ?? message.attachmentType ?? "audio/webm", filename });
    await this.prisma.privateMessage.update({ where: { id }, data: { transcript } });
    return { id: message.id, transcript };
  }

  async toggleReaction(userId: string, id: string, input: MessageReactionDto) {
    const message = await this.prisma.privateMessage.findFirst({ where: { id, status: "active", OR: [{ senderId: userId }, { recipientId: userId }] }, select: { id: true } });
    if (!message) throw new NotFoundException("Mesaj bulunamadı.");
    const key = { messageId_userId_emoji: { messageId: id, userId, emoji: input.emoji } };
    const existing = await this.prisma.messageReaction.findUnique({ where: key });
    if (existing) await this.prisma.messageReaction.delete({ where: key });
    else await this.prisma.messageReaction.create({ data: { messageId: id, userId, emoji: input.emoji } });
    return { active: !existing, emoji: input.emoji };
  }

  setTyping(userId: string, peerId: string) { this.typing.set(`${userId}:${peerId}`, Date.now() + 6000); return { ok: true }; }
  getTyping(userId: string, peerId: string) { return { typing: (this.typing.get(`${peerId}:${userId}`) ?? 0) > Date.now() }; }
  async setPreference(userId: string, peerId: string, input: ConversationPreferenceDto) { await this.ensureConversationVisible(userId, peerId); return this.prisma.conversationPreference.upsert({ where: { userId_peerId: { userId, peerId } }, create: { userId, peerId, ...input }, update: input }); }

  async removeConversation(userId: string, peerId: string) {
    await this.ensureConversationVisible(userId, peerId);
    await this.prisma.conversationPreference.upsert({
      where: { userId_peerId: { userId, peerId } },
      create: { userId, peerId, hiddenBefore: new Date() },
      update: { hiddenBefore: new Date(), pinned: false }
    });
    return { ok: true };
  }

  async markRead(userId: string, peerId: string) {
    await this.ensureConversationVisible(userId, peerId);
    const result = await this.prisma.privateMessage.updateMany({
      where: { status: "active", senderId: peerId, recipientId: userId, readAt: null },
      data: { readAt: new Date() }
    });
    return { updated: result.count };
  }

  private async ensureConversationVisible(userId: string, peerId: string) {
    const peer = await this.prisma.user.findUnique({ where: { id: peerId }, select: { id: true, status: true } });
    if (!peer || peer.status !== UserStatus.active) throw new NotFoundException("Kullanıcı bulunamadı.");
    const block = await this.prisma.userBlock.findFirst({
      where: { targetType: "user", OR: [{ userId, targetId: peerId }, { userId: peerId, targetId: userId }] }, select: { userId: true }
    });
    if (block) throw new ForbiddenException("Engellenen kullanıcılarla mesajlaşma görüntülenemez.");
  }

  /**
   * 17/10 #22: Postahane, yazma alanını baştan pasifleştirebilsin diye izleyicinin bu kullanıcıya
   * mesaj gönderip gönderemeyeceğini bildirir. Gönderimdeki sunucu denetimiyle aynı kuralı kullanır.
   */
  async messagingPermission(userId: string, peerId: string): Promise<{ canMessage: boolean; reason: "self" | "unavailable" | "blocked" | "privacy" | null }> {
    if (userId === peerId) return { canMessage: false, reason: "self" };
    const peer = await this.prisma.user.findUnique({ where: { id: peerId }, select: { id: true, status: true } });
    if (!peer || peer.status !== UserStatus.active) return { canMessage: false, reason: "unavailable" };
    const reason = await this.messagingRestriction(userId, peerId);
    return { canMessage: reason === null, reason };
  }

  private async messagingRestriction(senderId: string, recipientId: string): Promise<"blocked" | "privacy" | null> {
    const [block, privacy] = await Promise.all([
      this.prisma.userBlock.findFirst({
        where: { targetType: "user", OR: [{ userId: senderId, targetId: recipientId }, { userId: recipientId, targetId: senderId }] },
        select: { userId: true }
      }),
      this.prisma.privacySettings.findUnique({ where: { userId: recipientId }, select: { messageAudience: true } })
    ]);
    if (block) return "blocked";
    const audience = privacy?.messageAudience ?? "everybody";
    if (audience === "everybody") return null;
    const direct = await this.prisma.userFollow.findMany({ where: { followerId: recipientId }, select: { followingId: true } });
    if (audience === "following" && direct.some((follow) => follow.followingId === senderId)) return null;
    if (audience === "network" && direct.length) {
      const secondDegree = await this.prisma.userFollow.findFirst({
        where: { followerId: { in: direct.map((follow) => follow.followingId) }, followingId: senderId }, select: { followerId: true }
      });
      if (secondDegree) return null;
    }
    return "privacy";
  }

  private async ensureMessagingAllowed(senderId: string, recipientId: string) {
    const reason = await this.messagingRestriction(senderId, recipientId);
    if (reason === "blocked") throw new ForbiddenException("Engellenen kullanıcılarla mesajlaşılamaz.");
    if (reason === "privacy") throw new ForbiddenException("Alıcının mesaj gizlilik ayarı bu mesaja izin vermiyor.");
  }

  private stripRelations<T extends { sender?: unknown; recipient?: unknown }>(message: T) {
    const data = { ...message };
    delete data.sender;
    delete data.recipient;
    return data;
  }
}
