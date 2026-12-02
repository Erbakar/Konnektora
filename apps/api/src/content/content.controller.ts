import { composerMediaMaxBytes, contentMediaExtensions, contentMediaHelp } from "../common/media-policy";
import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ReportTargetType, User } from "@prisma/client";
import { randomUUID } from "crypto";
import { mkdirSync } from "fs";
import { durableStorage, removeDurableUpload } from "../media-storage/durable-storage";
import { resolve } from "path";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { OnboardingJwtAuthGuard } from "../auth/onboarding-jwt-auth.guard";
import { OptionalJwtAuthGuard } from "../auth/optional-jwt-auth.guard";
import { CreateCommentDto, CreateMediaDto, CreatePollDto, CreateReactionDto, ReorderProfileMediaDto, UpdateCommentDto, VotePollDto } from "./content.dto";
import { ContentService } from "./content.service";

mkdirSync(resolve(process.cwd(), "uploads"), { recursive: true });
const mediaExtensions = contentMediaExtensions;

@Controller()
export class ContentController {
  constructor(private readonly contentService: ContentService) {}

  @Get("media")
  @UseGuards(OptionalJwtAuthGuard)
  async listMedia(@Query("targetType") targetType?: ReportTargetType, @Query("targetId") targetId?: string, @CurrentUser() user?: User) {
    // 17/10 #14: gizli etkinliğin medya albümü, etkinliği göremeyenlere dönmez.
    if (targetType === ReportTargetType.event && targetId && !(await this.contentService.canViewEvent(targetId, user))) return [];
    return this.contentService.listMedia(targetType, targetId);
  }

  @Post("media")
  @UseGuards(JwtAuthGuard)
  createMedia(@Body() body: CreateMediaDto, @CurrentUser() user: User) {
    return this.contentService.createMedia(body, user);
  }

  @Post("media/:targetType/:targetId/upload")
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(FileInterceptor("file", {
    storage: durableStorage({ destination: resolve(process.cwd(), "uploads"), filename: (_request, file, callback) => callback(null, `${randomUUID()}${mediaExtensions[file.mimetype] ?? ""}`) }),
    // 26/11 #63 test dönüşü: Gönderiler yazma alanındaki telefon videoları için ortak sınır.
    limits: { fileSize: composerMediaMaxBytes },
    fileFilter: (_request, file, callback) => { const allowed = Boolean(mediaExtensions[file.mimetype]); callback(allowed ? null : new BadRequestException(contentMediaHelp), allowed); }
  }))
  async uploadContentMedia(@Param("targetType") targetType: ReportTargetType, @Param("targetId") targetId: string, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: User) {
    if (!file) throw new BadRequestException("Yüklenecek dosya bulunamadı.");
    try { return await this.contentService.createContentMedia(targetType, targetId, user, `/uploads/${file.filename}`, file.mimetype.startsWith("image/") ? "image" : "video"); }
    catch (error) { await removeDurableUpload(file.path).catch(() => undefined); throw error; }
  }

  @Post("media/event/pending/:batchId/upload")
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(FileInterceptor("file", {
    storage: durableStorage({ destination: resolve(process.cwd(), "uploads"), filename: (_request, file, callback) => callback(null, `${randomUUID()}${mediaExtensions[file.mimetype] ?? ""}`) }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_request, file, callback) => { const allowed = Boolean(mediaExtensions[file.mimetype]); callback(allowed ? null : new BadRequestException(contentMediaHelp), allowed); }
  }))
  async uploadPendingEventMedia(@Param("batchId") batchId: string, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: User) {
    if (!file) throw new BadRequestException("Yüklenecek dosya bulunamadı.");
    try { return await this.contentService.createPendingEventMedia(batchId, user, `/uploads/${file.filename}`, file.mimetype.startsWith("image/") ? "image" : "video"); }
    catch (error) { await removeDurableUpload(file.path).catch(() => undefined); throw error; }
  }

  @Post("media/event/:eventId/claim/:batchId")
  @UseGuards(JwtAuthGuard)
  claimPendingEventMedia(@Param("eventId") eventId: string, @Param("batchId") batchId: string, @CurrentUser() user: User) {
    return this.contentService.claimPendingEventMedia(eventId, batchId, user);
  }

  @Put("media/:targetType/:targetId/order")
  @UseGuards(JwtAuthGuard)
  reorderContentMedia(@Param("targetType") targetType: ReportTargetType, @Param("targetId") targetId: string, @Body() body: ReorderProfileMediaDto, @CurrentUser() user: User) {
    return this.contentService.reorderContentMedia(targetType, targetId, body.mediaIds, user);
  }

  /** 23/11 #58: medya açıklaması (en çok 30 karakter) */
  @Patch("media/:targetType/:targetId/:id/caption")
  @UseGuards(JwtAuthGuard)
  updateMediaCaption(@Param("targetType") targetType: ReportTargetType, @Param("targetId") targetId: string, @Param("id") id: string, @Body() body: { caption?: string }, @CurrentUser() user: User) {
    return this.contentService.updateMediaCaption(targetType, targetId, id, String(body?.caption ?? ""), user);
  }
  /** 23/11 #58: döndürülmüş / kırpılmış görsel eskisinin yerine geçer */
  @Post("media/:targetType/:targetId/:id/replace")
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(FileInterceptor("file", {
    storage: durableStorage({ destination: resolve(process.cwd(), "uploads"), filename: (_request, file, callback) => callback(null, `${randomUUID()}${mediaExtensions[file.mimetype] ?? ""}`) }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_request, file, callback) => { const allowed = file.mimetype.startsWith("image/") && Boolean(mediaExtensions[file.mimetype]); callback(allowed ? null : new BadRequestException("Yalnız resim dosyası yüklenebilir."), allowed); }
  }))
  async replaceMediaFile(@Param("targetType") targetType: ReportTargetType, @Param("targetId") targetId: string, @Param("id") id: string, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: User) {
    if (!file) throw new BadRequestException("Yüklenecek dosya bulunamadı.");
    try { return await this.contentService.replaceMediaFile(targetType, targetId, id, `/uploads/${file.filename}`, user); }
    catch (error) { await removeDurableUpload(file.path).catch(() => undefined); throw error; }
  }
  @Delete("media/:targetType/:targetId/:id")
  @UseGuards(JwtAuthGuard)
  deleteContentMedia(@Param("targetType") targetType: ReportTargetType, @Param("targetId") targetId: string, @Param("id") id: string, @CurrentUser() user: User) {
    return this.contentService.deleteContentMedia(targetType, targetId, id, user);
  }

  @Get("profile/media")
  @UseGuards(OnboardingJwtAuthGuard)
  listProfileMedia(@CurrentUser() user: User) {
    return this.contentService.listProfileMedia(user.id);
  }

  @Post("profile/media/upload")
  @UseGuards(OnboardingJwtAuthGuard)
  @UseInterceptors(FileInterceptor("file", {
    storage: durableStorage({
      destination: resolve(process.cwd(), "uploads"),
      filename: (_request, file, callback) => callback(null, `${randomUUID()}${mediaExtensions[file.mimetype] ?? ""}`)
    }),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_request, file, callback) => {
      const allowed = Boolean(mediaExtensions[file.mimetype]);
      callback(allowed ? null : new BadRequestException(contentMediaHelp), allowed);
    }
  }))
  async uploadProfileMedia(@UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: User) {
    if (!file) throw new BadRequestException("Yüklenecek dosya bulunamadı.");
    try {
      return await this.contentService.createProfileMedia(user.id, `/uploads/${file.filename}`, file.mimetype.startsWith("image/") ? "image" : "video");
    } catch (error) {
      await removeDurableUpload(file.path).catch(() => undefined);
      throw error;
    }
  }

  @Patch("profile/media/:id/profile-picture")
  @UseGuards(JwtAuthGuard)
  makeProfilePicture(@Param("id") id: string, @CurrentUser() user: User) {
    return this.contentService.makeProfilePicture(user.id, id);
  }

  @Put("profile/media/order")
  @UseGuards(JwtAuthGuard)
  reorderProfileMedia(@Body() body: ReorderProfileMediaDto, @CurrentUser() user: User) {
    return this.contentService.reorderProfileMedia(user.id, body.mediaIds);
  }

  @Delete("profile/media/:id")
  @UseGuards(JwtAuthGuard)
  deleteProfileMedia(@Param("id") id: string, @CurrentUser() user: User) {
    return this.contentService.deleteProfileMedia(user.id, id);
  }

  @Get("comments")
  @UseGuards(OptionalJwtAuthGuard)
  listComments(@Query("targetType") targetType: ReportTargetType, @Query("targetId") targetId: string, @CurrentUser() user?: User) {
    return this.contentService.listComments(targetType, targetId, user?.id);
  }

  @Post("comments")
  @UseGuards(JwtAuthGuard)
  createComment(@Body() body: CreateCommentDto, @CurrentUser() user: User) {
    return this.contentService.createComment(body, user);
  }

  @Patch("comments/:id")
  @UseGuards(JwtAuthGuard)
  updateComment(@Param("id") id: string, @Body() body: UpdateCommentDto, @CurrentUser() user: User) {
    return this.contentService.updateComment(id, body.body, user);
  }

  @Delete("comments/:id")
  @UseGuards(JwtAuthGuard)
  deleteComment(@Param("id") id: string, @CurrentUser() user: User) {
    return this.contentService.deleteComment(id, user);
  }

  @Post("comments/:id/poll")
  @UseGuards(JwtAuthGuard)
  createPoll(@Param("id") id: string, @Body() body: CreatePollDto, @CurrentUser() user: User) {
    return this.contentService.createPoll(id, body, user);
  }

  @Patch("comments/:id/poll")
  @UseGuards(JwtAuthGuard)
  updatePoll(@Param("id") id: string, @Body() body: CreatePollDto, @CurrentUser() user: User) {
    return this.contentService.updatePoll(id, body, user);
  }

  @Delete("comments/:id/poll")
  @UseGuards(JwtAuthGuard)
  deletePoll(@Param("id") id: string, @CurrentUser() user: User) {
    return this.contentService.deletePoll(id, user);
  }

  @Post("polls/:id/vote")
  @UseGuards(JwtAuthGuard)
  votePoll(@Param("id") id: string, @Body() body: VotePollDto, @CurrentUser() user: User) {
    return this.contentService.votePoll(id, body, user);
  }

  @Post("comments/:id/like")
  @UseGuards(JwtAuthGuard)
  toggleCommentLike(@Param("id") id: string, @CurrentUser() user: User) {
    return this.contentService.toggleCommentLike(id, user);
  }

  @Post("reactions")
  @UseGuards(JwtAuthGuard)
  createReaction(@Body() body: CreateReactionDto, @CurrentUser() user: User) {
    return this.contentService.createReaction(body, user);
  }

  @Post("views")
  @UseGuards(OptionalJwtAuthGuard)
  createView(@Body() body: { targetType: ReportTargetType; targetId: string; source?: string; referrer?: string; kind?: string }, @CurrentUser() user?: User) {
    return this.contentService.createView(body.targetType, body.targetId, user, body.source, body.referrer, body.kind);
  }

  @Post("shares")
  @UseGuards(OptionalJwtAuthGuard)
  createShare(@Body() body: { targetType: ReportTargetType; targetId: string; channel: string }, @CurrentUser() user?: User) {
    return this.contentService.createShare(body.targetType, body.targetId, body.channel, user);
  }

  @Post("actions")
  @UseGuards(OptionalJwtAuthGuard)
  createAction(@Body() body: { targetType: ReportTargetType; targetId: string; action: string }, @CurrentUser() user?: User) {
    return this.contentService.createAction(body.targetType, body.targetId, body.action, user);
  }
}
