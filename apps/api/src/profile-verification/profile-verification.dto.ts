import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from "class-validator";

export class CreateProfileVerificationDto {
  /** Eski istemciler: tek hareket görevi. */
  @IsOptional()
  @IsIn(["blink", "smile", "turn_left", "turn_right"])
  challenge?: string;

  /** 28/11 #22: sıralı hareket görevleri, virgülle ayrılmış (ör. "turn_left,smile,blink"). */
  @IsOptional()
  @IsString()
  @Matches(/^(blink|smile|turn_left|turn_right)(,(blink|smile|turn_left|turn_right)){0,3}$/)
  challenges?: string;
}

export class ReviewProfileVerificationDto {
  @IsIn(["approved", "rejected"])
  status!: "approved" | "rejected";

  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason?: string;
}
