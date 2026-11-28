import { ReminderRunnerService } from "./reminder-runner.service";
import { Module } from "@nestjs/common";
import { MailModule } from "../mail/mail.module";
import { SmsModule } from "../sms/sms.module";
import { AuthModule } from "../auth/auth.module";
import { AutomationsController } from "./automations.controller";
import { AutomationsService } from "./automations.service";
import { EmbedChecksService } from "./embed-checks.service";
@Module({ imports: [MailModule, SmsModule, AuthModule], controllers: [AutomationsController], providers: [AutomationsService, ReminderRunnerService, EmbedChecksService] }) export class AutomationsModule {}
