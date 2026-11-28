import { Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

/**
 * 28/11 #15.2.5: sesli mesajı AI ile yazıya dönüştürme.
 * OpenAI uyumlu `/audio/transcriptions` uç noktası kullanılır (OpenAI Whisper, Groq, Azure OpenAI, yerel whisper sunucuları…).
 * Yapılandırma: TRANSCRIPTION_API_KEY (zorunlu), TRANSCRIPTION_API_URL (varsayılan https://api.openai.com/v1),
 * TRANSCRIPTION_MODEL (varsayılan whisper-1). Anahtar yoksa servis kapalıdır ve açık bir Türkçe mesaj döner.
 */
export const transcriptionNotConfiguredMessage = "Sesli mesajı yazıya dönüştürme servisi henüz yapılandırılmadı. Lütfen daha sonra yeniden deneyin.";

@Injectable()
export class VoiceTranscriptionService {
  private readonly logger = new Logger(VoiceTranscriptionService.name);
  constructor(private readonly config: ConfigService) {}

  get configured() {
    return Boolean(this.config.get<string>("TRANSCRIPTION_API_KEY")?.trim());
  }

  async transcribe(audio: { bytes: Buffer; mimeType: string; filename: string }, language = "tr"): Promise<string> {
    const apiKey = this.config.get<string>("TRANSCRIPTION_API_KEY")?.trim();
    if (!apiKey) throw new ServiceUnavailableException(transcriptionNotConfiguredMessage);
    const baseUrl = (this.config.get<string>("TRANSCRIPTION_API_URL")?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
    const model = this.config.get<string>("TRANSCRIPTION_MODEL")?.trim() || "whisper-1";
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(audio.bytes)], { type: audio.mimeType }), audio.filename);
    form.set("model", model);
    form.set("language", language);
    form.set("response_format", "json");
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/audio/transcriptions`, { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, body: form, signal: AbortSignal.timeout(60_000) });
    } catch (error) {
      this.logger.warn(`Yazıya dönüştürme servisine ulaşılamadı: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException("Yazıya dönüştürme servisine şu anda ulaşılamıyor. Lütfen daha sonra yeniden deneyin.");
    }
    if (!response.ok) {
      this.logger.warn(`Yazıya dönüştürme servisi ${response.status} döndü.`);
      throw new ServiceUnavailableException("Sesli mesaj şu anda yazıya dönüştürülemedi. Lütfen daha sonra yeniden deneyin.");
    }
    const data = (await response.json().catch(() => null)) as { text?: unknown } | null;
    const text = typeof data?.text === "string" ? data.text.trim() : "";
    return text;
  }
}
