import { useMutation } from "@tanstack/react-query";
import { FileText, Mic, Pause, Play, Send, Square, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { resolveMediaUrl, transcribeVoiceMessage } from "../lib/api";
import {
  VOICE_MAX_MS,
  VOICE_PEAK_COUNT,
  formatRecorderTime,
  formatVoiceSpeed,
  levelFromTimeDomain,
  nextVoiceSpeed,
  pickRecorderMimeType,
  seekRatio,
  summarizePeaks,
  voiceClockLabel,
  voiceFileName,
} from "../lib/voiceMessage";

/**
 * 28/11 #15: Postane sesli mesajı.
 * - `useVoiceRecorder`: mikrofon izni, MediaRecorder kaydı, canlı ses düzeyi, 10 dakika sınırı.
 * - `VoiceRecorderPanel`: kayıt / önizleme arayüzü (süre "dd:ss:sl", dalga formu, çöp kutusu, durdur/oynat, gönder).
 * - `VoiceMessagePlayer`: gönderilen sesli mesaj balonu (oynat/duraklat, tıklanabilir dalga formu, geri sayım, hız, yazıya dönüştür).
 */
type Tr = (tr: string, en: string) => string;

export type VoiceRecording = { file: File; url: string; durationMs: number; peaks: number[] };
type RecorderStatus = "idle" | "requesting" | "recording" | "preview";

export function useVoiceRecorder(language: "tr" | "en") {
  const t: Tr = (tr, en) => (language === "tr" ? tr : en);
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [error, setError] = useState("");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [recording, setRecording] = useState<VoiceRecording | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const context = useRef<AudioContext | null>(null);
  const frame = useRef<number | undefined>(undefined);
  const limit = useRef<number | undefined>(undefined);
  const startedAt = useRef(0);
  const allLevels = useRef<number[]>([]);
  const discarded = useRef(false);

  const release = useCallback(() => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    window.clearTimeout(limit.current);
    frame.current = undefined;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    void context.current?.close().catch(() => undefined);
    context.current = null;
  }, []);

  const stop = useCallback(() => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  }, []);

  const discard = useCallback(() => {
    discarded.current = true;
    if (recorder.current?.state === "recording") recorder.current.stop();
    release();
    setRecording((current) => { if (current) URL.revokeObjectURL(current.url); return null; });
    setLevels([]);
    setElapsedMs(0);
    setError("");
    setStatus("idle");
  }, [release]);

  const start = useCallback(async () => {
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError(t("Bu tarayıcı ses kaydını desteklemiyor.", "This browser does not support voice recording."));
      return;
    }
    setStatus("requesting");
    let media: MediaStream;
    try {
      // Mikrofon izni yoksa tarayıcı burada izin ister.
      media = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (cause) {
      const denied = cause instanceof DOMException && (cause.name === "NotAllowedError" || cause.name === "SecurityError");
      setError(denied
        ? t("Mikrofon izni verilmedi. Tarayıcı ayarlarından bu site için mikrofon erişimine izin verip yeniden deneyin.", "Microphone permission was not granted. Allow microphone access for this site in your browser settings and try again.")
        : t("Mikrofona erişilemedi. Cihazınızda mikrofon olduğundan emin olup yeniden deneyin.", "The microphone could not be accessed. Make sure your device has a microphone and try again."));
      setStatus("idle");
      return;
    }
    stream.current = media;
    discarded.current = false;
    allLevels.current = [];
    const mimeType = pickRecorderMimeType();
    const instance = new MediaRecorder(media, mimeType ? { mimeType } : undefined);
    recorder.current = instance;
    const chunks: Blob[] = [];
    instance.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    instance.onstop = () => {
      const durationMs = Math.min(VOICE_MAX_MS, performance.now() - startedAt.current);
      release();
      if (discarded.current) return;
      const { type, name } = voiceFileName(instance.mimeType || mimeType || "audio/webm");
      const file = new File(chunks, name, { type });
      setRecording({ file, url: URL.createObjectURL(file), durationMs, peaks: summarizePeaks(allLevels.current, VOICE_PEAK_COUNT) });
      setElapsedMs(durationMs);
      setStatus("preview");
    };
    // Canlı dalga formu için ses düzeyi örneklenir.
    try {
      const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        const audioContext = new AudioContextClass();
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 1024;
        audioContext.createMediaStreamSource(media).connect(analyser);
        context.current = audioContext;
        const samples = new Uint8Array(analyser.fftSize);
        let lastSample = 0;
        const tick = () => {
          const now = performance.now();
          const elapsed = now - startedAt.current;
          setElapsedMs(Math.min(elapsed, VOICE_MAX_MS));
          if (now - lastSample >= 80) {
            lastSample = now;
            analyser.getByteTimeDomainData(samples);
            const level = levelFromTimeDomain(samples);
            allLevels.current.push(level);
            setLevels((current) => [...current.slice(-(VOICE_PEAK_COUNT - 1)), level]);
          }
          frame.current = requestAnimationFrame(tick);
        };
        frame.current = requestAnimationFrame(tick);
      }
    } catch {
      // Dalga formu çizilemese de kayıt sürer.
    }
    startedAt.current = performance.now();
    instance.start(250);
    setLevels([]);
    setElapsedMs(0);
    setStatus("recording");
    // 28/11 #15.1.7: en çok 10 dakika; süre dolunca kayıt kendiliğinden durur.
    limit.current = window.setTimeout(() => { if (instance.state === "recording") instance.stop(); }, VOICE_MAX_MS);
    if (!context.current) {
      const timer = () => { setElapsedMs(Math.min(performance.now() - startedAt.current, VOICE_MAX_MS)); if (instance.state === "recording") frame.current = requestAnimationFrame(timer); };
      frame.current = requestAnimationFrame(timer);
    }
  }, [language, release]);

  useEffect(() => () => { discarded.current = true; if (recorder.current?.state === "recording") recorder.current.stop(); release(); }, [release]);
  useEffect(() => () => { if (recording) URL.revokeObjectURL(recording.url); }, [recording]);

  return { status, error, elapsedMs, levels, recording, start, stop, discard, active: status !== "idle" };
}

/** Ortak ses oynatıcı durumu: oynat/duraklat, konum, hız. WebM kayıtlarında tarayıcı süreyi bilmeyebilir; saklanan süre kullanılır. */
function useAudioPlayback(src: string | null, knownDurationSeconds: number) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [speed, setSpeed] = useState<number>(1);
  const duration = knownDurationSeconds > 0 ? knownDurationSeconds : mediaDuration;
  useEffect(() => {
    if (!src) return;
    const element = new Audio(src);
    element.preload = "metadata";
    audio.current = element;
    const onTime = () => setCurrent(element.currentTime);
    const onMeta = () => { if (Number.isFinite(element.duration)) setMediaDuration(element.duration); };
    const onEnd = () => { setPlaying(false); setCurrent(0); element.currentTime = 0; };
    const onPause = () => setPlaying(false);
    const onPlay = () => setPlaying(true);
    element.addEventListener("timeupdate", onTime);
    element.addEventListener("loadedmetadata", onMeta);
    element.addEventListener("durationchange", onMeta);
    element.addEventListener("ended", onEnd);
    element.addEventListener("pause", onPause);
    element.addEventListener("play", onPlay);
    return () => {
      element.pause();
      element.removeEventListener("timeupdate", onTime);
      element.removeEventListener("loadedmetadata", onMeta);
      element.removeEventListener("durationchange", onMeta);
      element.removeEventListener("ended", onEnd);
      element.removeEventListener("pause", onPause);
      element.removeEventListener("play", onPlay);
      audio.current = null;
      setPlaying(false);
      setCurrent(0);
    };
  }, [src]);
  useEffect(() => { if (audio.current) audio.current.playbackRate = speed; }, [speed, src]);
  const toggle = () => {
    const element = audio.current;
    if (!element) return;
    if (element.paused) void Promise.resolve(element.play()).catch(() => setPlaying(false));
    else element.pause();
  };
  const seek = (ratio: number) => {
    const element = audio.current;
    if (!element || !duration) return;
    element.currentTime = ratio * duration;
    setCurrent(ratio * duration);
    if (element.paused) void Promise.resolve(element.play()).catch(() => setPlaying(false));
  };
  const cycleSpeed = () => setSpeed((value) => nextVoiceSpeed(value));
  return { playing, current, duration, speed, toggle, seek, cycleSpeed };
}

/** Dalga formu: çalınan kısım farklı renkte; çubuğa dokununca o noktadan çalar. */
export function VoiceWaveform({ peaks, progress, onSeek, label, live = false }: { peaks: number[]; progress: number; onSeek?: (ratio: number) => void; label: string; live?: boolean }) {
  const bars = peaks.length ? peaks : Array.from({ length: VOICE_PEAK_COUNT }, () => 0);
  const handleClick = (event: MouseEvent<HTMLDivElement>) => { if (onSeek) onSeek(seekRatio(event.clientX, event.currentTarget.getBoundingClientRect())); };
  const handleKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onSeek) return;
    if (event.key === "ArrowRight") { event.preventDefault(); onSeek(Math.min(1, progress + 0.05)); }
    if (event.key === "ArrowLeft") { event.preventDefault(); onSeek(Math.max(0, progress - 0.05)); }
  };
  return (
    <div
      aria-label={label}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={Math.round(progress * 100)}
      className={`voice-waveform${live ? " is-live" : ""}${onSeek ? " is-seekable" : ""}`}
      onClick={handleClick}
      onKeyDown={handleKey}
      role={onSeek ? "slider" : "img"}
      tabIndex={onSeek ? 0 : undefined}
    >
      {bars.map((peak, index) => (
        <i className={!live && (index + 0.5) / bars.length <= progress ? "is-played" : undefined} key={index} style={{ height: `${Math.max(12, Math.round(peak * 100))}%` }} />
      ))}
    </div>
  );
}

export function VoiceRecorderPanel({ recorder, language, sending, progress, onSend }: {
  recorder: ReturnType<typeof useVoiceRecorder>;
  language: "tr" | "en";
  sending: boolean;
  progress?: number | null;
  onSend: (recording: VoiceRecording) => void;
}) {
  const t: Tr = (tr, en) => (language === "tr" ? tr : en);
  const preview = useAudioPlayback(recorder.recording?.url ?? null, (recorder.recording?.durationMs ?? 0) / 1000);
  const recordingNow = recorder.status === "recording";
  const previewing = recorder.status === "preview" && recorder.recording;
  const shownMs = previewing && (preview.playing || preview.current > 0) ? preview.current * 1000 : recorder.elapsedMs;
  return (
    <div className={`voice-recorder${recordingNow ? " is-recording" : ""}`} role="group" aria-label={t("Sesli mesaj kaydı", "Voice message recording")}>
      <button aria-label={t("Ses kaydını sil", "Delete recording")} className="voice-recorder-trash" disabled={sending} onClick={recorder.discard} title={t("Ses kaydını sil", "Delete recording")} type="button"><Trash2 size={18} /></button>
      {recordingNow ? (
        <button aria-label={t("Kaydı durdur", "Stop recording")} className="voice-recorder-toggle is-stop" onClick={recorder.stop} title={t("Kaydı durdur", "Stop recording")} type="button"><Square size={16} fill="currentColor" /></button>
      ) : (
        <button aria-label={preview.playing ? t("Önizlemeyi duraklat", "Pause preview") : t("Kaydı önizle", "Play preview")} className="voice-recorder-toggle" disabled={!previewing} onClick={preview.toggle} title={preview.playing ? t("Duraklat", "Pause") : t("Önizle", "Preview")} type="button">{preview.playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button>
      )}
      {recordingNow ? <span aria-hidden="true" className="voice-recorder-dot" /> : null}
      <time className="voice-recorder-time" aria-live="off">{formatRecorderTime(shownMs)}</time>
      <VoiceWaveform
        label={recordingNow ? t("Kayıt ses dalgası", "Recording waveform") : t("Önizleme ses dalgası; dokunduğunuz noktadan çalar", "Preview waveform; tap to play from that point")}
        live={recordingNow}
        onSeek={previewing ? preview.seek : undefined}
        peaks={recordingNow ? recorder.levels : recorder.recording?.peaks ?? []}
        progress={previewing && preview.duration ? preview.current / preview.duration : 0}
      />
      <button
        aria-label={t("Ses kaydını gönder", "Send voice message")}
        className="primary-action voice-recorder-send"
        disabled={sending || recorder.status === "requesting"}
        onClick={() => {
          if (recorder.recording) onSend(recorder.recording);
          else if (recordingNow) recorder.stop();
        }}
        title={recordingNow ? t("Kaydı bitir", "Finish recording") : t("Gönder", "Send")}
        type="button"
      >
        <Send size={17} />
        <span>{sending ? `${t("Gönderiliyor…", "Sending…")}${progress ? ` %${progress}` : ""}` : recordingNow ? t("Bitir", "Finish") : t("Gönder", "Send")}</span>
      </button>
      {recordingNow ? <small className="voice-recorder-limit">{t("En fazla 10 dakika", "Up to 10 minutes")}</small> : null}
    </div>
  );
}

/** Yazma alanının sağındaki mikrofon düğmesi. */
export function VoiceMicButton({ language, disabled, onClick, pending }: { language: "tr" | "en"; disabled?: boolean; onClick: () => void; pending?: boolean }) {
  const t: Tr = (tr, en) => (language === "tr" ? tr : en);
  return <button aria-label={t("Sesli mesaj kaydet", "Record voice message")} className="message-voice-action" disabled={disabled || pending} onClick={onClick} title={t("Sesli mesaj kaydet", "Record voice message")} type="button"><Mic size={19} aria-hidden="true" /></button>;
}

export function VoiceMessagePlayer({ messageId, url, durationMs, peaks, transcript: savedTranscript, language, mine }: {
  messageId: string;
  url: string;
  durationMs?: number | null;
  peaks?: number[] | null;
  transcript?: string | null;
  language: "tr" | "en";
  mine: boolean;
}) {
  const t: Tr = (tr, en) => (language === "tr" ? tr : en);
  const player = useAudioPlayback(resolveMediaUrl(url), (durationMs ?? 0) / 1000);
  const [showTranscript, setShowTranscript] = useState(false);
  const transcribe = useMutation({ mutationFn: () => transcribeVoiceMessage(messageId) });
  const transcript = transcribe.data?.transcript ?? savedTranscript ?? null;
  const started = player.playing || player.current > 0;
  return (
    <div className={`voice-message${mine ? " is-mine" : ""}`}>
      <div className="voice-message-player">
        <button aria-label={player.playing ? t("Duraklat", "Pause") : t("Oynat", "Play")} className="voice-message-toggle" onClick={player.toggle} type="button">{player.playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button>
        <VoiceWaveform label={t("Sesli mesaj; dokunduğunuz noktadan çalar", "Voice message; tap to play from that point")} onSeek={player.seek} peaks={peaks ?? []} progress={player.duration ? player.current / player.duration : 0} />
        <time className="voice-message-clock" aria-label={started ? t("Kalan süre", "Remaining time") : t("Süre", "Duration")}>{voiceClockLabel(player.duration, player.current, started)}</time>
        <button aria-label={t(`Oynatma hızı ${formatVoiceSpeed(player.speed, language)}`, `Playback speed ${formatVoiceSpeed(player.speed, language)}`)} className="voice-message-speed" onClick={player.cycleSpeed} type="button">{formatVoiceSpeed(player.speed, language)}</button>
      </div>
      <button
        className="voice-message-transcribe"
        disabled={transcribe.isPending}
        onClick={() => {
          if (showTranscript && transcript !== null) { setShowTranscript(false); return; }
          setShowTranscript(true);
          if (transcript === null && !transcribe.isPending) transcribe.mutate();
        }}
        type="button"
      >
        <FileText size={14} aria-hidden="true" />
        {transcribe.isPending ? t("Yazıya dönüştürülüyor…", "Transcribing…") : showTranscript && transcript !== null ? t("Yazıyı gizle", "Hide text") : t("Yazıya dönüştür", "Convert to text")}
      </button>
      {showTranscript && transcript !== null ? <p className="voice-message-transcript">{transcript || t("Kayıtta anlaşılır bir konuşma bulunamadı.", "No clear speech was found in the recording.")}</p> : null}
      {showTranscript && transcribe.isError ? <p className="form-error voice-message-transcript" role="alert">{transcribe.error instanceof Error && transcribe.error.message ? transcribe.error.message : t("Sesli mesaj şu anda yazıya dönüştürülemedi.", "The voice message could not be transcribed right now.")}</p> : null}
    </div>
  );
}
