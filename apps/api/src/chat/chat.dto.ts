import { Type } from "class-transformer";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";
import { shareTargetInputTypes } from "./shared-content";

export class ConversationMessagesQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class SendPrivateMessageDto {
  @IsUUID()
  recipientId!: string;

  @IsString()
  @MaxLength(5000)
  body!: string;

  @IsOptional() @IsUUID() replyToId?: string;

  /** 28/11 #15: sesli mesajın süresi (ms, en çok 10 dakika). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(600_000) audioDurationMs?: number;
  /** 28/11 #15: dalga formu tepe değerleri; JSON dizi metni (çok parçalı formdan gelir). */
  @IsOptional() @IsString() @MaxLength(4000) audioPeaks?: string;
  /** 28/11 #43: Paylaş penceresinden özel mesajla paylaşılan içerik. */
  @IsOptional() @IsIn(shareTargetInputTypes) sharedType?: string;
  @IsOptional() @IsUUID() sharedId?: string;
}

/** 28/11 #5: düzenlemede metin boş olabilir (yalnız medya kalan mesaj); `removeAttachment` mesajın kendi medyasını kaldırır. */
export class EditPrivateMessageDto {
  @IsString() @MaxLength(5000) body!: string;
  @IsOptional() @IsBoolean() removeAttachment?: boolean;
}
export class MessageReactionDto { @IsString() @IsIn(["❤️", "👍", "😂", "😮", "😢", "🎉"]) emoji!: string; }
export class ConversationPreferenceDto {
  @IsOptional() @IsBoolean() pinned?: boolean;
  @IsOptional() @IsBoolean() muted?: boolean;
  @IsOptional() @IsBoolean() archived?: boolean;
}
