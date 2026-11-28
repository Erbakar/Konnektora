import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AdminCampaignsController, CampaignsController } from "./campaigns.controller";

@Module({
  imports: [AuthModule],
  controllers: [CampaignsController, AdminCampaignsController],
})
export class CampaignsModule {}
