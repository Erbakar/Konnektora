import { Body, Controller, Get, Param, Post, Put, UseGuards } from "@nestjs/common";
import { User } from "@prisma/client";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { CouponQuoteDto, SyncEventCouponsDto } from "./coupons.dto";
import { CouponsService } from "./coupons.service";

// 28/11 #41: promosyon & indirim kuponları.
@Controller() export class CouponsController {
  constructor(private readonly coupons: CouponsService) {}
  @Get("events/:eventId/coupons") @UseGuards(JwtAuthGuard) list(@Param("eventId") eventId: string, @CurrentUser() user: User) { return this.coupons.list(eventId, user); }
  @Put("events/:eventId/coupons") @UseGuards(JwtAuthGuard) sync(@Param("eventId") eventId: string, @Body() body: SyncEventCouponsDto, @CurrentUser() user: User) { return this.coupons.sync(eventId, body.coupons, user); }
  @Post("ticket-types/:id/coupon-quote") @UseGuards(JwtAuthGuard) quote(@Param("id") id: string, @Body() body: CouponQuoteDto, @CurrentUser() user: User) { return this.coupons.quote(id, body.code, body.quantity, user); }
}
