import { BadRequestException, HttpException, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ProfileVerificationService } from "./profile-verification.service";

describe("ProfileVerificationService", () => {
  const user = { findUnique: jest.fn(), update: jest.fn() };
  const mediaFile = { findFirst: jest.fn() };
  const profileVerification = {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    count: jest.fn().mockResolvedValue(0),
  };
  const prisma = {
    user,
    mediaFile,
    profileVerification,
    $transaction: jest.fn(async (callback: any) =>
      callback({ user, profileVerification }),
    ),
  };
  const config = {
    get: jest.fn((key: string) =>
      key === "NODE_ENV" ? "development" : undefined,
    ),
  } as unknown as ConfigService;
  const service = new ProfileVerificationService(prisma as never, config);

  beforeEach(() => jest.clearAllMocks());

  it("automatically approves an eligible individual in development", async () => {
    user.findUnique.mockResolvedValue({
      accountType: "individual",
      profileVerifiedAt: null,
    });
    profileVerification.findFirst.mockResolvedValue(null);
    mediaFile.findFirst.mockResolvedValue({
      id: "media-1",
      url: "/uploads/profile.jpg",
    });
    profileVerification.create.mockImplementation(({ data }) =>
      Promise.resolve({
        id: "verification-1",
        ...data,
        reviewedAt: new Date(),
      }),
    );
    user.update.mockResolvedValue({});
    const result = await service.submit(
      "user-1",
      "private-selfie.jpg",
      "blink",
    );
    expect(result.verified).toBe(true);
    expect(profileVerification.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        status: "approved",
        faceMatchScore: 0.98,
        livenessScore: 0.97,
      }),
      omit: { selfieBytes: true },
    }));
    expect(user.update).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { profileVerifiedAt: expect.any(Date) },
    });
  });

  it("rejects corporate accounts from the individual flow", async () => {
    user.findUnique.mockResolvedValue({
      accountType: "corporate",
      profileVerifiedAt: null,
    });
    await expect(
      service.submit("user-1", "selfie.jpg", "smile"),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe("28/11 #22: fully automatic sequential liveness tasks", () => {
    const eligible = () => {
      user.findUnique.mockResolvedValue({ accountType: "individual", profileVerifiedAt: null });
      mediaFile.findFirst.mockResolvedValue({ id: "media-1", url: "/uploads/profile.jpg" });
      profileVerification.create.mockImplementation(({ data }) => Promise.resolve({ id: "verification-1", ...data }));
      user.update.mockResolvedValue({});
    };
    const withConfig = (values: Record<string, string>) => new ProfileVerificationService(prisma as never, { get: (key: string) => values[key] } as unknown as ConfigService);
    const frames = [new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3])];
    afterEach(() => { jest.restoreAllMocks(); });

    it("sends every task frame to the provider and decides immediately without a manual review state", async () => {
      eligible();
      const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue({ ok: true, json: async () => ({ faceMatchScore: 0.95, livenessScore: 0.93, challengesPassed: [true, true, true] }) } as Response);
      const result = await withConfig({ NODE_ENV: "production", FACE_VERIFICATION_URL: "https://provider.test/verify" }).submit("user-1", "a.jpg", "turn_left,smile,blink", undefined, frames);
      const payload = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body));
      expect(payload.challenges).toEqual(["turn_left", "smile", "blink"]);
      expect(payload.frames.map((frame: { challenge: string }) => frame.challenge)).toEqual(["turn_left", "smile", "blink"]);
      expect(result.verified).toBe(true);
      expect(profileVerification.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "approved", challenge: "turn_left,smile,blink", reviewedAt: expect.any(Date) }) }));
    });

    it("rejects (never pends) when a task was not performed, so the user can retry right away", async () => {
      eligible();
      jest.spyOn(global, "fetch").mockResolvedValue({ ok: true, json: async () => ({ faceMatchScore: 0.95, livenessScore: 0.8, challengesPassed: [true, false] }) } as Response);
      const result = await withConfig({ NODE_ENV: "production", FACE_VERIFICATION_URL: "https://provider.test/verify" }).submit("user-1", "a.jpg", "turn_right,blink", undefined, frames.slice(0, 2));
      expect(result.request.status).toBe("rejected");
      expect(user.update).not.toHaveBeenCalled();
    });

    it("does not create a pending request when the provider is missing in production or unreachable", async () => {
      eligible();
      await expect(withConfig({ NODE_ENV: "production" }).submit("user-1", "a.jpg", "smile", frames[0])).rejects.toBeInstanceOf(ServiceUnavailableException);
      jest.spyOn(global, "fetch").mockResolvedValue({ ok: false, status: 502 } as Response);
      await expect(withConfig({ NODE_ENV: "production", FACE_VERIFICATION_URL: "https://provider.test/verify" }).submit("user-1", "a.jpg", "smile", frames[0])).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(profileVerification.create).not.toHaveBeenCalled();
    });

    it("limits automatic attempts per day and validates the task list", async () => {
      eligible();
      profileVerification.count.mockResolvedValueOnce(5);
      await expect(service.submit("user-1", "a.jpg", "smile", frames[0])).rejects.toBeInstanceOf(HttpException);
      await expect(service.submit("user-1", "a.jpg", "smile,smile")).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.submit("user-1", "a.jpg", "smile,blink", undefined, frames)).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  it("updates the public verification timestamp when an admin reviews", async () => {
    profileVerification.findUnique.mockResolvedValue({
      id: "request-1",
      userId: "user-1",
    });
    profileVerification.update.mockResolvedValue({
      id: "request-1",
      status: "approved",
    });
    user.update.mockResolvedValue({});
    await service.review("request-1", "admin-1", { status: "approved" });
    expect(user.update).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { profileVerifiedAt: expect.any(Date) },
    });
  });
  it("reads stored private evidence without relying on the temporary upload directory", async () => {
    const bytes = new Uint8Array([255, 216, 255, 0, 255, 217]);
    profileVerification.findUnique.mockResolvedValue({ selfieUrl: "missing-from-disk.jpg", selfieBytes: bytes });
    expect(await service.evidence("request-1")).toEqual(Buffer.from(bytes));
  });
  it("omits evidence bytes from status and admin list responses", async () => {
    user.findUnique.mockResolvedValue({ accountType: "individual", profileVerifiedAt: null });
    profileVerification.findFirst.mockResolvedValue(null); profileVerification.findMany.mockResolvedValue([]);
    await service.status("user-1"); await service.listAdmin();
    expect(profileVerification.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({ omit: { selfieBytes: true } }));
    expect(profileVerification.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ omit: { selfieBytes: true } }));
  });
});
