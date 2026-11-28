import { IsDateString, IsIn, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export class DiscoveryFeedQueryDto {
  @IsOptional() @IsIn(["local", "global"]) scope?: "local" | "global";
  @IsOptional() @IsString() @MaxLength(120) city?: string;
  @IsOptional() @IsString() @MaxLength(120) country?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

export class DiscoverySearchQueryDto {
  @IsString() @MinLength(2) @MaxLength(100) q!: string;
  /** 28/11 #1-6.6/6.7: konum (üye değilse ya da ayarlarında yoksa). */
  @IsOptional() @IsString() @MaxLength(120) city?: string;
  @IsOptional() @IsString() @MaxLength(120) country?: string;
}

/** 28/11 #1: "Trend aramalar" için arama kaydı. */
export class DiscoverySearchLogDto {
  @IsString() @MinLength(2) @MaxLength(100) q!: string;
  @IsOptional() @IsIn(["header", "search_page"]) source?: "header" | "search_page";
}
