import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { readFile } from "fs/promises";
import { basename, resolve } from "path";
import { PrismaService } from "../prisma/prisma.service";
import { ReviewProfileVerificationDto } from "./profile-verification.dto";

/** 28/11 #22: canlılık için sıralı hareket görevleri. */
export const VERIFICATION_CHALLENGES = ["turn_left", "turn_right", "smile", "blink"] as const;
export type VerificationChallenge = (typeof VERIFICATION_CHALLENGES)[number];
/** 24 saatte en fazla bu kadar otomatik deneme (kaba kuvvet denemelerine karşı). */
export const MAX_VERIFICATION_ATTEMPTS_PER_DAY = 5;

export function parseChallenges(value: string | string[]) {
  const list = (Array.isArray(value) ? value : value.split(",")).map((item) => item.trim()).filter(Boolean);
  if (!list.length || list.length > VERIFICATION_CHALLENGES.length || new Set(list).size !== list.length || list.some((item) => !(VERIFICATION_CHALLENGES as readonly string[]).includes(item)))
    throw new BadRequestException("Geçersiz hareket görevi listesi.");
  return list as VerificationChallenge[];
}

@Injectable()
export class ProfileVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** 28/11 #22: sağlayıcı yapılandırılmışsa (veya geliştirme ortamında simülatörle) doğrulama tamamen otomatiktir. */
  automaticAvailable() {
    return Boolean(this.config.get<string>("FACE_VERIFICATION_URL")) || this.config.get<string>("NODE_ENV") !== "production";
  }

  async status(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { accountType: true, profileVerifiedAt: true },
    });
    if (!user) throw new NotFoundException("Kullanıcı bulunamadı.");
    const request = await this.prisma.profileVerification.findFirst({
      where: { userId },
      orderBy: { createdAt: "desc" },
      omit: { selfieBytes: true },
    });
    return {
      eligible: user.accountType === "individual",
      verified: Boolean(user.profileVerifiedAt),
      verifiedAt: user.profileVerifiedAt,
      request,
      automaticAvailable: this.automaticAvailable(),
    };
  }

  /**
   * 28/11 #22: kullanıcı sıralı hareket görevlerini (ör. sola dön → gülümse → göz kırp) tamamlar; her görevin
   * karesi sağlayıcıya gönderilir ve karar anında verilir (onay / ret). Ekip incelemesine ("pending") düşen
   * başvuru oluşturulmaz; sağlayıcıya ulaşılamazsa hiçbir kayıt oluşturulmadan "tekrar dene" hatası döner.
   */
  async submit(userId: string, selfieUrl: string, challenge: string | string[], selfieBytes?: Uint8Array, frames: Uint8Array[] = []) {
    const challenges = parseChallenges(challenge);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { accountType: true, profileVerifiedAt: true },
    });
    if (!user) throw new NotFoundException("Kullanıcı bulunamadı.");
    if (user.accountType !== "individual")
      throw new BadRequestException(
        "Kurumsal hesaplar KYC doğrulamasını kullanmalıdır.",
      );
    if (user.profileVerifiedAt)
      throw new HttpException("Profil zaten doğrulandı.", HttpStatus.CONFLICT);
    if (frames.length && frames.length !== challenges.length)
      throw new BadRequestException("Her hareket görevi için bir kamera karesi gerekli.");
    const attempts = await this.prisma.profileVerification.count({
      where: { userId, createdAt: { gte: new Date(Date.now() - 86_400_000) } },
    });
    if (attempts >= MAX_VERIFICATION_ATTEMPTS_PER_DAY)
      throw new HttpException("Bugün için doğrulama deneme hakkın doldu. Lütfen 24 saat sonra tekrar dene.", HttpStatus.TOO_MANY_REQUESTS);
    const reference = await this.prisma.mediaFile.findFirst({
      where: {
        contentType: "user",
        contentId: userId,
        type: "image",
        status: "active",
      },
      orderBy: [{ isProfilePicture: "desc" }, { sortOrder: "asc" }],
    });
    if (!reference)
      throw new BadRequestException(
        "Önce bir profil fotoğrafı yüklemelisiniz.",
      );
    const evidence = selfieBytes ?? frames[0];
    const decision = await this.verify(reference.url, selfieUrl, challenges, evidence, frames);
    const request = await this.prisma.$transaction(async (tx) => {
      const created = await tx.profileVerification.create({
        data: {
          userId,
          referenceMediaId: reference.id,
          selfieUrl,
          selfieBytes: evidence ? new Uint8Array(evidence) : undefined,
          challenge: challenges.join(","),
          ...decision,
          reviewedAt: new Date(),
        },
        omit: { selfieBytes: true },
      });
      if (decision.status === "approved")
        await tx.user.update({
          where: { id: userId },
          data: { profileVerifiedAt: new Date() },
        });
      return created;
    });
    return {
      eligible: true,
      verified: request.status === "approved",
      verifiedAt: request.status === "approved" ? request.reviewedAt : null,
      request,
      automaticAvailable: true,
    };
  }

  listAdmin(status?: "pending" | "approved" | "rejected") {
    return this.prisma.profileVerification.findMany({
      where: { status },
      omit: { selfieBytes: true },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            username: true,
            email: true,
            accountType: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  /** 28/11 #22'den önce "ekip incelemesine" düşmüş eski başvuruları kapatmak için korunur. */
  async review(
    id: string,
    reviewerId: string,
    input: ReviewProfileVerificationDto,
  ) {
    const request = await this.prisma.profileVerification.findUnique({
      where: { id },
    });
    if (!request)
      throw new NotFoundException("Doğrulama başvurusu bulunamadı.");
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.profileVerification.update({
        where: { id },
        data: {
          status: input.status,
          decisionReason: input.reason?.trim() || null,
          reviewedById: reviewerId,
          reviewedAt: new Date(),
        },
        omit: { selfieBytes: true },
      });
      await tx.user.update({
        where: { id: request.userId },
        data: {
          profileVerifiedAt: input.status === "approved" ? new Date() : null,
        },
      });
      return updated;
    });
  }

  async evidence(id: string) {
    const request = await this.prisma.profileVerification.findUnique({
      where: { id }, select: { selfieUrl: true, selfieBytes: true },
    });
    if (!request) throw new NotFoundException("Doğrulama kanıtı bulunamadı.");
    if (request.selfieBytes) return Buffer.from(request.selfieBytes);
    try { return await readFile(resolve(process.cwd(), "verification-uploads", basename(request.selfieUrl))); }
    catch { throw new NotFoundException("Doğrulama kanıtı bulunamadı."); }
  }

  private async verify(
    referenceUrl: string,
    selfieUrl: string,
    challenges: VerificationChallenge[],
    selfieBytes?: Uint8Array,
    frames: Uint8Array[] = [],
  ): Promise<{ status: "approved" | "rejected"; provider: string; faceMatchScore?: number; livenessScore?: number; decisionReason: string }> {
    const webhook = this.config.get<string>("FACE_VERIFICATION_URL");
    if (!webhook) {
      if (this.config.get<string>("NODE_ENV") === "production")
        throw new ServiceUnavailableException("Otomatik profil doğrulaması şu anda kullanılamıyor. Lütfen daha sonra tekrar dene.");
      return {
        status: "approved",
        provider: "development_simulator",
        faceMatchScore: 0.98,
        livenessScore: 0.97,
        decisionReason: "Geliştirme ortamı otomatik doğrulaması.",
      };
    }
    const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
    const selfieBase64 = toBase64(selfieBytes ?? (
      await readFile(
        resolve(process.cwd(), "verification-uploads", basename(selfieUrl)),
      )
    ));
    const apiUrl =
      this.config.get<string>("PUBLIC_API_URL")?.replace(/\/$/, "") ??
      "http://localhost:3000";
    let result: { faceMatchScore: number; livenessScore: number; challengesPassed?: boolean[] };
    try {
      const response = await fetch(webhook, {
        signal: AbortSignal.timeout(20000),
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(this.config.get<string>("FACE_VERIFICATION_API_KEY")
            ? {
                Authorization: `Bearer ${this.config.get<string>("FACE_VERIFICATION_API_KEY")}`,
              }
            : {}),
        },
        body: JSON.stringify({
          referenceUrl: referenceUrl.startsWith("/")
            ? `${apiUrl}${referenceUrl}`
            : referenceUrl,
          // Geriye dönük uyumluluk: tek kare + ilk görev.
          selfie: { mimeType: "image/jpeg", base64: selfieBase64 },
          challenge: challenges[0],
          // 28/11 #22: sıralı hareket görevleri ve her görevin karesi.
          challenges,
          frames: (frames.length ? frames : [selfieBytes ?? Buffer.from(selfieBase64, "base64")]).map((bytes, index) => ({ challenge: challenges[index] ?? challenges[0], mimeType: "image/jpeg", base64: toBase64(bytes) })),
        }),
      });
      if (!response.ok) throw new Error(`provider ${response.status}`);
      result = (await response.json()) as typeof result;
    } catch {
      throw new ServiceUnavailableException("Otomatik doğrulama servisi şu anda yanıt vermedi. Lütfen birazdan tekrar dene.");
    }
    const challengesOk = !Array.isArray(result.challengesPassed) || (result.challengesPassed.length >= challenges.length && result.challengesPassed.every(Boolean));
    const faceOk = Number(result.faceMatchScore) >= 0.9;
    const livenessOk = Number(result.livenessScore) >= 0.9 && challengesOk;
    return {
      status: faceOk && livenessOk ? "approved" : "rejected",
      provider: "external",
      faceMatchScore: result.faceMatchScore,
      livenessScore: result.livenessScore,
      decisionReason: faceOk && livenessOk
        ? "Otomatik doğrulama başarılı."
        : !faceOk
          ? "Kamera görüntüsü profil fotoğrafınla eşleşmedi. Yüzünün net göründüğü bir ortamda tekrar dene."
          : "Hareket görevleri doğrulanamadı. Her görevi kameraya bakarak yeniden dene.",
    };
  }
}
