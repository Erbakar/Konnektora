import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { User } from "@prisma/client";
import { IsOptional, IsString, MaxLength } from "class-validator";
import { AdminGuard } from "../auth/admin.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RequirePermissions } from "../auth/permissions";
import { PrismaService } from "../prisma/prisma.service";
import { campaignProgress, grantCampaignReward } from "./campaign-engine";
import { INSTAGRAM_TIER } from "./campaign-rules";

export class GrantInstagramCampaignDto {
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

/** 28/11 #31: Kampanyalar sayfasındaki kişisel ilerleme (geçerli davet, üyelikle sonuçlanan davet, kazanılan hediyeler). */
@Controller("campaigns")
@UseGuards(JwtAuthGuard)
export class CampaignsController {
  constructor(private readonly prisma: PrismaService) {}
  @Get("me") me(@CurrentUser() user: User) {
    return campaignProgress(this.prisma, user.id);
  }
}

/** 28/11 #31: Instagram kampanyası elle doğrulanır; Backoffice her bireysel üyeye bir kez 1 aylık Premium tanımlar. */
@Controller("admin/campaigns")
@UseGuards(AdminGuard)
@RequirePermissions("finance.manage")
export class AdminCampaignsController {
  constructor(private readonly prisma: PrismaService) {}
  @Post("instagram/:userId") grantInstagram(@Param("userId", ParseUUIDPipe) userId: string, @Body() body: GrantInstagramCampaignDto, @CurrentUser() actor: User) {
    return grantCampaignReward(this.prisma, userId, INSTAGRAM_TIER, { actorId: actor.id, note: body?.note || "Instagram kampanyası", strict: true });
  }
  @Get("rewards") rewards() {
    return this.prisma.campaignReward.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  }
}
