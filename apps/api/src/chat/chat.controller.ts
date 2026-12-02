import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { randomUUID } from "crypto";
import { mkdirSync } from "fs";
import { durableStorage, removeDurableUpload } from "../media-storage/durable-storage";
import { resolve } from "path";
import { User } from "@prisma/client";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { ChatService } from "./chat.service";
import { composerMediaMaxBytes, contentMediaExtensions } from "../common/media-policy";
import { voiceMessageExtensions } from "./voice-message";
import { ConversationMessagesQueryDto, ConversationPreferenceDto, EditPrivateMessageDto, MessageReactionDto, SendPrivateMessageDto } from "./chat.dto";

mkdirSync(resolve(process.cwd(), "uploads"), { recursive: true });
// 26/11 #62.11 test dönüşü: medya seçicinin kabul ettiği tüm türler (WebM, AVIF, BMP, iPhone MOV) mesajda da kabul edilir.
// 28/11 #15: sesli mesaj kayıtları (WebM/Ogg Opus, MP4/AAC…) de aynı medya deposuna yazılır.
const messageFileExtensions: Record<string, string> = { ...contentMediaExtensions, "application/pdf": ".pdf", "text/plain": ".txt", ...voiceMessageExtensions };

@Controller("me")
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Get("conversations")
  conversations(@CurrentUser() user: User) {
    return this.chatService.listConversations(user.id);
  }

  @Get("conversations/:peerId/messages")
  messages(@Param("peerId") peerId: string, @Query() query: ConversationMessagesQueryDto, @CurrentUser() user: User) {
    return this.chatService.listMessages(user.id, peerId, query);
  }

  @Post("private-messages")
  @UseInterceptors(FileInterceptor("attachment", { storage: durableStorage({ destination: resolve(process.cwd(), "uploads"), filename: (_request, file, callback) => callback(null, `${randomUUID()}${messageFileExtensions[file.mimetype] ?? ""}`) }), limits: { fileSize: composerMediaMaxBytes }, fileFilter: (_request, file, callback) => { const allowed = Boolean(messageFileExtensions[file.mimetype]); callback(allowed ? null : new BadRequestException("Yalnız görsel (JPG, PNG, WebP, GIF, AVIF, BMP), video (MP4, WebM, MOV), ses kaydı, PDF veya metin dosyası gönderilebilir."), allowed); } }))
  async send(@Body() body: SendPrivateMessageDto, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() user: User) {
    try { return await this.chatService.send(user, body, file); }
    catch (error) { if (file) await removeDurableUpload(file.path).catch(() => undefined); throw error; }
  }

  /** 17/10 #22: izleyici bu kullanıcıya özel mesaj gönderebilir mi? */
  @Get("conversations/:peerId/permission")
  permission(@Param("peerId") peerId: string, @CurrentUser() user: User) {
    return this.chatService.messagingPermission(user.id, peerId);
  }

  @Patch("conversations/:peerId/read")
  markRead(@Param("peerId") peerId: string, @CurrentUser() user: User) {
    return this.chatService.markRead(user.id, peerId);
  }

  @Get("messages/search") search(@Query("q") query: string, @CurrentUser() user: User) { return this.chatService.search(user.id, query ?? ""); }
  @Patch("private-messages/:id") edit(@Param("id") id: string, @Body() body: EditPrivateMessageDto, @CurrentUser() user: User) { return this.chatService.edit(user.id, id, body); }
  /** 28/11 #15.2.5: sesli mesajı AI ile yazıya dönüştürür (sonuç mesajda saklanır). */
  @Post("private-messages/:id/transcribe") transcribe(@Param("id") id: string, @CurrentUser() user: User) { return this.chatService.transcribe(user.id, id); }
  @Delete("private-messages/:id") remove(@Param("id") id: string, @CurrentUser() user: User) { return this.chatService.remove(user.id, id); }
  @Post("private-messages/:id/reactions") react(@Param("id") id: string, @Body() body: MessageReactionDto, @CurrentUser() user: User) { return this.chatService.toggleReaction(user.id, id, body); }
  @Post("conversations/:peerId/typing") typing(@Param("peerId") peerId: string, @CurrentUser() user: User) { return this.chatService.setTyping(user.id, peerId); }
  @Get("conversations/:peerId/typing") typingStatus(@Param("peerId") peerId: string, @CurrentUser() user: User) { return this.chatService.getTyping(user.id, peerId); }
  @Patch("conversations/:peerId/preferences") preference(@Param("peerId") peerId: string, @Body() body: ConversationPreferenceDto, @CurrentUser() user: User) { return this.chatService.setPreference(user.id, peerId, body); }
  @Delete("conversations/:peerId") removeConversation(@Param("peerId") peerId: string, @CurrentUser() user: User) { return this.chatService.removeConversation(user.id, peerId); }
}
