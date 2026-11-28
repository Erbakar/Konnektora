import { Body, Controller, Headers, HttpCode, Post, UseGuards } from "@nestjs/common";
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { AutomationsService } from "./automations.service";
import { EmbedChecksService } from "./embed-checks.service";

/** 28/11 #55: tarayıcıda yüklenemeyen gömme bildirimi. */
export class ReportBrokenEmbedDto {
  @IsUUID() commentId!: string;
  @IsString() @MaxLength(2000) url!: string;
  @IsOptional() @IsIn(["tag_comment", "event_comment", "place_comment"]) targetType?: string;
}

@Controller("automations")
export class AutomationsController {
  constructor(private readonly service: AutomationsService, private readonly embeds: EmbedChecksService) {}

  @Post("event-reminders/run")
  run(@Headers("x-cron-secret") secret?: string) { this.service.assertSecret(secret); return this.service.sendEventReminders(); }

  /** 28/11 #55: zamanlanmış YouTube / SoundCloud bağlantı kontrolü (cron anahtarı gerekli). */
  @Post("embed-checks/run")
  runEmbedChecks(@Headers("x-cron-secret") secret?: string) { this.service.assertSecret(secret); return this.embeds.runScheduled(); }

  @Post("embed-reports")
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  reportEmbed(@Body() body: ReportBrokenEmbedDto) { return this.embeds.report({ commentId: body.commentId, url: body.url }); }
}
