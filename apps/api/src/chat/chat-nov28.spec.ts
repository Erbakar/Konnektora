import { BadRequestException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { UserStatus } from "@prisma/client";
import { privacyContext } from "../common/privacy-context";
import { ChatService } from "./chat.service";
import { loadSharedContent, resolveShareTarget } from "./shared-content";
import { parseAudioPeaks } from "./voice-message";
import { transcriptionNotConfiguredMessage, VoiceTranscriptionService } from "./voice-transcription.service";

describe("28/11 Postane: sesli mesaj, paylaşım, arama ve düzenleme", () => {
  const privateMessage = { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), updateMany: jest.fn() };
  const userBlock = { findMany: jest.fn(), findFirst: jest.fn() };
  const user = { findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() };
  const privacySettings = { findUnique: jest.fn() };
  const userFollow = { findMany: jest.fn(), findFirst: jest.fn() };
  const conversationPreference = { findMany: jest.fn(), findUnique: jest.fn(), upsert: jest.fn() };
  const contentComment = { findFirst: jest.fn(), findMany: jest.fn() };
  const post = { findFirst: jest.fn(), findMany: jest.fn() };
  const event = { findFirst: jest.fn(), findMany: jest.fn() };
  const place = { findFirst: jest.fn(), findMany: jest.fn() };
  const tag = { findFirst: jest.fn(), findMany: jest.fn() };
  const storedUpload = { findUnique: jest.fn() };
  const notifications = { dispatch: jest.fn() };
  const tx = { privateMessage, $queryRaw: jest.fn().mockResolvedValue([]) };
  const prisma = {
    privateMessage, userBlock, user, privacySettings, userFollow, conversationPreference, contentComment, post, event, place, tag, storedUpload,
    $transaction: jest.fn(async (operation: unknown) => typeof operation === "function" ? operation(tx) : Promise.all(operation as Promise<unknown>[])),
  };
  const transcription = { configured: false, transcribe: jest.fn() };
  const service = new ChatService(prisma as never, notifications as never, transcription as never);
  const sender = { id: "11111111-1111-4111-8111-111111111111", name: "Sender", username: "sender" } as any;
  const peer = { id: "22222222-2222-4222-8222-222222222222", name: "Ayşe Yılmaz", username: "ayse", status: UserStatus.active, accountType: "individual", companyName: null, privacySettings: { profileNameAudience: "everybody" }, uploadedMedia: [] };
  const me = { ...peer, id: sender.id, name: "Sender", username: "sender" };

  beforeEach(() => {
    jest.clearAllMocks();
    userBlock.findFirst.mockResolvedValue(null);
    privacySettings.findUnique.mockResolvedValue(null);
    userFollow.findMany.mockResolvedValue([]);
    user.findUnique.mockResolvedValue(peer);
    transcription.configured = false;
  });

  describe("#15 sesli mesaj", () => {
    const audio = { filename: "v.webm", mimetype: "audio/webm", originalname: "sesli-mesaj.webm", size: 2048 } as Express.Multer.File;

    it("ses dosyasını süre ve dalga formuyla saklar, bildirimde 'Sesli mesaj gönderdi' yazar", async () => {
      privateMessage.create.mockImplementation(async ({ data }) => ({ id: "m-voice", ...data }));
      await service.send(sender, { recipientId: peer.id, body: "", audioDurationMs: 4210, audioPeaks: "[0.2, 1.4, -1, 0.5555]" }, audio);
      expect(privateMessage.create).toHaveBeenCalledWith({ data: expect.objectContaining({ attachmentType: "audio/webm", attachmentDurationMs: 4210, attachmentPeaks: [0.2, 1, 0, 0.556], body: "" }) });
      expect(notifications.dispatch).toHaveBeenCalledWith(expect.objectContaining({ body: "Sesli mesaj gönderdi" }));
    });

    it("10 dakikadan uzun kaydı ve ses dışı dosyaya süre eklenmesini reddeder", async () => {
      await expect(service.send(sender, { recipientId: peer.id, body: "", audioDurationMs: 11 * 60_000 }, audio)).rejects.toBeInstanceOf(BadRequestException);
      const image = { ...audio, mimetype: "image/png" } as Express.Multer.File;
      await expect(service.send(sender, { recipientId: peer.id, body: "", audioDurationMs: 1000 }, image)).rejects.toBeInstanceOf(BadRequestException);
      expect(privateMessage.create).not.toHaveBeenCalled();
    });

    it("dalga formu verisini doğrular", () => {
      expect(parseAudioPeaks(undefined)).toBeUndefined();
      expect(parseAudioPeaks(JSON.stringify(Array.from({ length: 500 }, () => 0.5)))).toHaveLength(200);
      expect(() => parseAudioPeaks("[\"a\"]")).toThrow(BadRequestException);
      expect(() => parseAudioPeaks("{")).toThrow(BadRequestException);
    });

    it("yazıya dönüştürme yapılandırılmamışsa Türkçe açıklamayla 503 döner; kayıtlı döküm yeniden kullanılır", async () => {
      privateMessage.findFirst.mockResolvedValue({ id: "m-voice", attachmentUrl: "/uploads/v.webm", attachmentType: "audio/webm", transcript: null });
      await expect(service.transcribe(sender.id, "m-voice")).rejects.toThrow(new ServiceUnavailableException(transcriptionNotConfiguredMessage));
      privateMessage.findFirst.mockResolvedValue({ id: "m-voice", attachmentUrl: "/uploads/v.webm", attachmentType: "audio/webm", transcript: "Merhaba" });
      await expect(service.transcribe(sender.id, "m-voice")).resolves.toEqual({ id: "m-voice", transcript: "Merhaba" });
      expect(transcription.transcribe).not.toHaveBeenCalled();
    });

    it("yapılandırılmışsa ses kaydını medya deposundan okuyup sağlayıcıya gönderir ve sonucu saklar", async () => {
      transcription.configured = true;
      transcription.transcribe.mockResolvedValue("Yarın görüşelim");
      privateMessage.findFirst.mockResolvedValue({ id: "m-voice", attachmentUrl: "/uploads/v.webm", attachmentType: "audio/webm", transcript: null });
      storedUpload.findUnique.mockResolvedValue({ bytes: Buffer.from([1, 2, 3]), mimeType: "audio/webm" });
      await expect(service.transcribe(sender.id, "m-voice")).resolves.toEqual({ id: "m-voice", transcript: "Yarın görüşelim" });
      expect(transcription.transcribe).toHaveBeenCalledWith(expect.objectContaining({ mimeType: "audio/webm", filename: "v.webm" }));
      expect(privateMessage.update).toHaveBeenCalledWith({ where: { id: "m-voice" }, data: { transcript: "Yarın görüşelim" } });
    });

    it("sesli olmayan mesajı yazıya dönüştürmez", async () => {
      privateMessage.findFirst.mockResolvedValue({ id: "m1", attachmentUrl: null, attachmentType: null, transcript: null });
      await expect(service.transcribe(sender.id, "m1")).rejects.toBeInstanceOf(BadRequestException);
      privateMessage.findFirst.mockResolvedValue(null);
      await expect(service.transcribe(sender.id, "m1")).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("VoiceTranscriptionService", () => {
    it("anahtar yoksa sağlayıcıyı çağırmaz", async () => {
      const fetchSpy = jest.spyOn(global, "fetch");
      const provider = new VoiceTranscriptionService({ get: () => undefined } as never);
      expect(provider.configured).toBe(false);
      await expect(provider.transcribe({ bytes: Buffer.from([1]), mimeType: "audio/webm", filename: "a.webm" })).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    });

    it("OpenAI uyumlu uç noktaya gönderir ve metni döndürür", async () => {
      const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue(new Response(JSON.stringify({ text: " Merhaba " }), { status: 200 }));
      const config: Record<string, string> = { TRANSCRIPTION_API_KEY: "test-key", TRANSCRIPTION_API_URL: "https://stt.example.test/v1/" };
      const provider = new VoiceTranscriptionService({ get: (key: string) => config[key] } as never);
      await expect(provider.transcribe({ bytes: Buffer.from([1]), mimeType: "audio/webm", filename: "a.webm" })).resolves.toBe("Merhaba");
      expect(fetchSpy).toHaveBeenCalledWith("https://stt.example.test/v1/audio/transcriptions", expect.objectContaining({ method: "POST" }));
      fetchSpy.mockRestore();
    });
  });

  describe("#43 paylaşılan içerik", () => {
    it("'post' hedefini gönderinin gerçek türüne çevirir", async () => {
      contentComment.findFirst.mockResolvedValue({ id: "c1", targetType: "event" });
      await expect(resolveShareTarget(prisma as never, "post", "c1")).resolves.toEqual({ type: "event_post", id: "c1" });
      contentComment.findFirst.mockResolvedValue(null);
      post.findFirst.mockResolvedValue({ id: "p1" });
      await expect(resolveShareTarget(prisma as never, "post", "p1")).resolves.toEqual({ type: "social_post", id: "p1" });
      post.findFirst.mockResolvedValue(null);
      await expect(resolveShareTarget(prisma as never, "post", "x")).rejects.toBeInstanceOf(NotFoundException);
      await expect(resolveShareTarget(prisma as never, "media", "x")).rejects.toBeInstanceOf(BadRequestException);
    });

    it("mesaj metni olmadan içerik paylaşımını kaydeder", async () => {
      tag.findFirst.mockResolvedValue({ id: "t1" });
      privateMessage.create.mockImplementation(async ({ data }) => ({ id: "m-share", ...data }));
      await service.send(sender, { recipientId: peer.id, body: "", sharedType: "tag", sharedId: "33333333-3333-4333-8333-333333333333" });
      expect(privateMessage.create).toHaveBeenCalledWith({ data: expect.objectContaining({ sharedContentType: "tag", sharedContentId: "33333333-3333-4333-8333-333333333333" }) });
      expect(notifications.dispatch).toHaveBeenCalledWith(expect.objectContaining({ body: "Bir içerik paylaştı" }));
    });

    it("kartları güncel bilgilerle çözer; gönderi bağlantısı gönderiye kaydırır; silinen içerik erişilemez görünür", async () => {
      contentComment.findMany.mockResolvedValue([{ id: "c1", targetType: "event", targetId: "e1", body: "Harika geceydi" }]);
      post.findMany.mockResolvedValue([]);
      event.findMany.mockResolvedValue([{ id: "e1", title: "Gece Yürüyüşü", slug: "gece", startsAt: new Date("2026-12-01T18:00:00Z"), endsAt: null, timezone: "Europe/Istanbul", format: "offline", coverImageUrl: null, locationName: null, city: "İstanbul", country: "Türkiye", region: null, place: { name: "Moda Sahil" } }]);
      place.findMany.mockResolvedValue([]);
      tag.findMany.mockResolvedValue([{ id: "t1", name: "Caz", slug: "caz", usageCount: 0 }]);
      user.findMany.mockResolvedValue([]);
      const cards = await loadSharedContent(prisma as never, [
        { sharedContentType: "event_post", sharedContentId: "c1" },
        { sharedContentType: "tag", sharedContentId: "t1" },
        { sharedContentType: "place", sharedContentId: "gone" },
      ]);
      expect(cards.get("event_post:c1")).toMatchObject({ available: true, href: "/events/gece#post-c1", title: "Gece Yürüyüşü", venue: "Moda Sahil", body: "Harika geceydi" });
      expect(cards.get("tag:t1")).toMatchObject({ available: true, href: "/tags/caz", title: "Caz", usageCount: 0 });
      expect(cards.get("place:gone")).toMatchObject({ available: false, href: null });
    });
  });

  describe("#18 #19 mesaj araması", () => {
    const now = new Date();
    it("kişinin kullanıcı adı, görünür ad soyadı ve marka adıyla eşleşir; gizli ad soyadla eşleşmez", async () => {
      const hidden = { ...peer, id: "44444444-4444-4444-8444-444444444444", username: "gizli", name: "Ayşe Gizli", privacySettings: { profileNameAudience: "nobody" } };
      const brand = { ...peer, id: "55555555-5555-4555-8555-555555555555", username: "kahveci", name: "Mehmet Ayşegül", accountType: "corporate", companyName: "Ayşe Kahve" };
      privateMessage.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { id: "m1", senderId: peer.id, recipientId: sender.id, body: "son", status: "active", createdAt: now, updatedAt: now, sender: peer, recipient: me },
          { id: "m0", senderId: peer.id, recipientId: sender.id, body: "eski", status: "active", createdAt: now, updatedAt: now, sender: peer, recipient: me },
          { id: "m2", senderId: hidden.id, recipientId: sender.id, body: "x", status: "active", createdAt: now, updatedAt: now, sender: hidden, recipient: me },
          { id: "m3", senderId: sender.id, recipientId: brand.id, body: "y", status: "active", createdAt: now, updatedAt: now, sender: me, recipient: brand },
        ]);
      const result = await privacyContext.run({ viewerId: sender.id, following: new Set(), network: new Set(), blocked: new Set() }, () => service.search(sender.id, "ayşe"));
      expect(result.map((item) => item.id)).toEqual(["m1", "m3"]);
      expect(result[0]).toMatchObject({ matchedBy: "peer", peer: { username: "ayse", name: "Ayşe Yılmaz" } });
      expect(result[1]).toMatchObject({ peer: { username: "kahveci", name: "Ayşe Kahve" } });
    });
  });

  describe("#5 mesaj düzenleme", () => {
    it("mesajın medyasını kaldırabilir; metin de boşsa reddeder", async () => {
      const createdAt = new Date();
      privateMessage.findUnique.mockResolvedValue({ id: "m1", status: "active", senderId: sender.id, createdAt, attachmentUrl: "/uploads/a.jpg", sharedContentId: null });
      privateMessage.update.mockResolvedValue({ id: "m1" });
      await service.edit(sender.id, "m1", { body: "yeni metin", removeAttachment: true });
      expect(privateMessage.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ body: "yeni metin", attachmentUrl: null }) }));
      await expect(service.edit(sender.id, "m1", { body: " ", removeAttachment: true })).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.edit(sender.id, "m1", { body: "" })).resolves.toEqual({ id: "m1" });
    });
  });
});
