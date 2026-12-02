import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileFieldsInterceptor } from "@nestjs/platform-express";
import { User } from "@prisma/client";
import { randomUUID } from "crypto";
import { memoryStorage } from "multer";
import type { Response } from "express";
import { AdminGuard } from "../auth/admin.guard";
import { CurrentUser } from "../auth/current-user.decorator";
import { JwtAuthGuard } from "../auth/jwt-auth.guard";
import { RequirePermissions } from "../auth/permissions";
import {
  CreateProfileVerificationDto,
  ReviewProfileVerificationDto,
} from "./profile-verification.dto";
import { ProfileVerificationService } from "./profile-verification.service";


@Controller()
export class ProfileVerificationController {
  constructor(private readonly verification: ProfileVerificationService) {}

  @Get("profile/verification")
  @UseGuards(JwtAuthGuard)
  status(@CurrentUser() user: User) {
    return this.verification.status(user.id);
  }

  @Post("profile/verification")
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    // 28/11 #22: "frames" = sıralı hareket görevlerinin kareleri; "selfie" eski tek kareli istemciler için.
    FileFieldsInterceptor([{ name: "selfie", maxCount: 1 }, { name: "frames", maxCount: 4 }], {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 5 },
      fileFilter: (_request, file, callback) =>
        callback(
          file.mimetype === "image/jpeg"
            ? null
            : new BadRequestException("Doğrulama karesi JPEG olmalıdır."),
          file.mimetype === "image/jpeg",
        ),
    }),
  )
  async submit(
    @UploadedFiles() files: { selfie?: Express.Multer.File[]; frames?: Express.Multer.File[] } | undefined,
    @Body() body: CreateProfileVerificationDto,
    @CurrentUser() user: User,
  ) {
    const frames = (files?.frames ?? []).map((file) => new Uint8Array(file.buffer));
    const selfie = files?.selfie?.[0];
    if (!selfie && !frames.length) throw new BadRequestException("Kamera karesi bulunamadı.");
    const challenges = body.challenges ?? body.challenge;
    if (!challenges) throw new BadRequestException("Hareket görevi belirtilmedi.");
    return this.verification.submit(user.id, `${randomUUID()}.jpg`, challenges, selfie ? new Uint8Array(selfie.buffer) : undefined, frames);
  }

  @Get("admin/profile-verifications")
  @UseGuards(AdminGuard)
  @RequirePermissions("media.manage")
  list(@Query("status") status?: "pending" | "approved" | "rejected") {
    return this.verification.listAdmin(status);
  }

  @Get("admin/profile-verifications/:id/evidence")
  @UseGuards(AdminGuard)
  @RequirePermissions("media.manage")
  async evidence(@Param("id") id: string, @Res({ passthrough: true }) response: Response) {
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(
      await this.verification.evidence(id),
      { type: "image/jpeg" },
    );
  }

  @Patch("admin/profile-verifications/:id")
  @UseGuards(AdminGuard)
  @RequirePermissions("media.manage")
  review(
    @Param("id") id: string,
    @Body() body: ReviewProfileVerificationDto,
    @CurrentUser() admin: User,
  ) {
    return this.verification.review(id, admin.id, body);
  }
}
