import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEmail, IsIn, IsOptional, IsString, IsUrl, IsUUID, Matches, MaxLength, MinLength, ValidateNested } from "class-validator";

export class UpdateProfileDto {
  @IsOptional() @IsString() @MaxLength(120) region?: string;
  @IsOptional() @IsString() @MaxLength(24) postalCode?: string;
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(160)
  email?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Matches(/^[\p{L}\p{N}.-]+$/u)
  username?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  country?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  district?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;

  @IsOptional()
  @IsIn(["male", "female"])
  gender?: "male" | "female";

  @IsOptional()
  @IsDateString()
  birthDate?: string;

  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(500)
  website?: string;

  /** 28/11 #54: 1–4 web sitesi. Gönderilirse "website" yerine geçer; ilk adres "website" olarak saklanır. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @IsUrl({ require_protocol: true }, { each: true })
  @MaxLength(500, { each: true })
  websites?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(160)
  companyName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  tradeName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  companyType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  businessCategory?: string;
}

export class UpgradeCorporateAccountDto {
  @IsOptional() @IsString() @MaxLength(120) region?: string;
  @IsOptional() @IsString() @MaxLength(24) postalCode?: string;
  @IsString() @MinLength(2) @MaxLength(160)
  companyName!: string;

  @IsString() @MinLength(2) @MaxLength(160)
  tradeName!: string;

  @IsIn(["sole_proprietorship", "limited_or_corporation", "association", "foundation", "public_body", "other"])
  companyType!: string;

  @IsIn(["event_organizer", "restaurant_bar_cafe", "night_club", "university_club", "ngo", "brand", "tourism_company", "sports_club", "other"])
  businessCategory!: string;

  @IsString() @MinLength(2) @MaxLength(120)
  country!: string;

  @IsOptional() @IsString() @MaxLength(120)
  city?: string;

  @IsOptional() @IsString() @MaxLength(120)
  district?: string;

  @IsOptional() @IsString() @MaxLength(500)
  address?: string;
}

export class UpdatePrivacySettingsDto {
  @IsIn(["everybody", "following", "network"])
  messageAudience!: "everybody" | "following" | "network";

  @IsBoolean()
  directoryDiscoverable!: boolean;

  @IsIn(["everybody", "following", "network", "nobody"])
  eventAudience!: "everybody" | "following" | "network" | "nobody";

  @IsIn(["everybody", "following", "network"])
  eventInviteAudience!: "everybody" | "following" | "network";

  @IsIn(["everybody", "following", "network", "nobody"])
  placeAudience!: "everybody" | "following" | "network" | "nobody";

  @IsIn(["everybody", "following", "network"])
  placeInviteAudience!: "everybody" | "following" | "network";

  @IsOptional() @IsIn(["everybody", "following", "network", "nobody"])
  profileNameAudience?: "everybody" | "following" | "network" | "nobody";
  @IsOptional() @IsIn(["everybody", "following", "network", "nobody"])
  demographicsAudience?: "everybody" | "following" | "network" | "nobody";
  @IsOptional() @IsIn(["everybody", "following", "network", "nobody"])
  locationAudience?: "everybody" | "following" | "network" | "nobody";
  @IsOptional() @IsIn(["everybody", "following", "network", "nobody"])
  websiteAudience?: "everybody" | "following" | "network" | "nobody";
  @IsOptional() @IsIn(["everybody", "following", "network", "nobody"])
  businessAudience?: "everybody" | "following" | "network" | "nobody";
  @IsOptional() @IsIn(["everybody", "following", "network", "nobody"])
  addressAudience?: "everybody" | "following" | "network" | "nobody";
  @IsOptional() @IsIn(["everybody", "following", "network", "nobody"])
  tradeNameAudience?: "everybody" | "following" | "network" | "nobody";
}

export class NotificationPreferenceDto {
  @IsIn(["tag_request", "private_message", "mention", "comment", "password_changed", "email_changed", "phone_changed", "login", "admin_message", "event_invite", "event_manager", "place_invite", "place_manager"])
  topic!: "tag_request" | "private_message" | "mention" | "comment" | "password_changed" | "email_changed" | "phone_changed" | "login" | "admin_message" | "event_invite" | "event_manager" | "place_invite" | "place_manager";

  @IsIn(["none", "both", "email", "push"])
  channel!: "none" | "both" | "email" | "push";
}

export class UpdateNotificationPreferencesDto {
  @IsArray()
  @ArrayMaxSize(13)
  @ValidateNested({ each: true })
  @Type(() => NotificationPreferenceDto)
  preferences!: NotificationPreferenceDto[];
}

export class CreateUserBlockDto {
  @IsIn(["user", "tag", "event", "place"])
  targetType!: "user" | "tag" | "event" | "place";

  @IsUUID()
  targetId!: string;
}

export class TagAffinityInputDto {
  @IsUUID()
  tagId!: string;

  @IsIn(["like", "ok", "dislike"])
  sentiment!: "like" | "ok" | "dislike";
}

export class UpdateTagAffinitiesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TagAffinityInputDto)
  affinities!: TagAffinityInputDto[];
}

export class CreateProfileTagSuggestionDto extends TagAffinityInputDto {}

export class DecideProfileTagSuggestionDto {
  @IsIn(["accept", "decline", "cancel"])
  action!: "accept" | "decline" | "cancel";
}

export class UpdateProfileInterestsDto {
  @IsArray()
  @IsUUID("4", { each: true })
  tagIds!: string[];
}
