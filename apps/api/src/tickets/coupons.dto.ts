import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from "class-validator";

// 28/11 #41: "Adım 7: Promosyonlar & İndirimler" kupon formu.
export class EventCouponInputDto {
  @IsOptional() @IsUUID() id?: string;
  @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @IsString() @MinLength(3) @MaxLength(40) code!: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsIn(["active", "inactive"]) status?: "active" | "inactive";
  @IsIn(["percent", "fixed", "free_ticket"]) discountType!: "percent" | "fixed" | "free_ticket";
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(100) discountPercent?: number;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(99_999_999) discountAmount?: number;
  @IsOptional() @IsString() @MaxLength(8) currency?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) totalUsageLimit?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) perUserTicketLimit?: number;
  @IsOptional() @Type(() => Number) @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(99_999_999) minPurchaseAmount?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) minTicketCount?: number;
  @IsOptional() @IsDateString() validFrom?: string;
  @IsOptional() @IsDateString() validUntil?: string;
}
export class SyncEventCouponsDto {
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => EventCouponInputDto) coupons!: EventCouponInputDto[];
}
export class CouponQuoteDto {
  @IsString() @MaxLength(60) code!: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(20) quantity!: number;
}
