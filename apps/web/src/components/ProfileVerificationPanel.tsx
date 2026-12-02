import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Camera, Check, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getProfileVerification, submitProfileVerificationSequence } from "../lib/api";
import { getServiceErrorMessage } from "../lib/serviceErrors";
import { CameraAccessError, cameraErrorMessage, openCamera } from "../lib/camera";
import { useLanguage } from "../lib/i18n";
import "../styles/nov28-g7.css";

type ChallengeValue = "blink" | "smile" | "turn_left" | "turn_right";
const challenges: Array<{ value: ChallengeValue; tr: string; en: string }> = [
  { value: "turn_left", tr: "Başını hafifçe sola çevir", en: "Turn your head slightly left" },
  { value: "turn_right", tr: "Başını hafifçe sağa çevir", en: "Turn your head slightly right" },
  { value: "smile", tr: "Gülümse", en: "Smile" },
  { value: "blink", tr: "İki kez göz kırp", en: "Blink twice" },
];

/** 28/11 #22: her denemede 4 hareketten rastgele sıralanmış 3 görev. */
export function pickVerificationTasks(random = Math.random) {
  const pool = [...challenges];
  for (let index = pool.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [pool[index], pool[swap]] = [pool[swap]!, pool[index]!];
  }
  return pool.slice(0, 3);
}

/** Küçük gri tonlu karelerin ortalama piksel farkı (0–255): hareket algılama için. */
export function frameDifference(baseline: Uint8ClampedArray, current: Uint8ClampedArray) {
  const length = Math.min(baseline.length, current.length);
  if (!length) return 0;
  let total = 0;
  for (let index = 0; index < length; index += 4) {
    const a = (baseline[index]! + baseline[index + 1]! + baseline[index + 2]!) / 3;
    const b = (current[index]! + current[index + 1]! + current[index + 2]!) / 3;
    total += Math.abs(a - b);
  }
  return total / (length / 4);
}

const SAMPLE_MS = 200;
const SETTLE_MS = 700;
const MOTION_THRESHOLD = 9;
const TASK_TIMEOUT_MS = 7000;

export function ProfileVerificationPanel({ userId }: { userId: string }) {
  const { language } = useLanguage();
  const t = (tr: string, en: string) => language === "tr" ? tr : en;
  const queryClient = useQueryClient();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [error, setError] = useState("");
  const [tasks, setTasks] = useState(() => pickVerificationTasks());
  const [taskIndex, setTaskIndex] = useState(-1);
  const framesRef = useRef<Array<{ challenge: ChallengeValue; blob: Blob }>>([]);
  const verification = useQuery({
    queryKey: ["profile-verification", userId],
    queryFn: getProfileVerification,
  });
  const submit = useMutation({
    mutationFn: submitProfileVerificationSequence,
    onSuccess: (data) => {
      queryClient.setQueryData(["profile-verification", userId], data);
      stopCamera();
      void queryClient.invalidateQueries({ queryKey: ["public-profile"] });
    },
    onError: (reason) => {
      stopCamera();
      setError(
        getServiceErrorMessage(
          reason,
          t("Fotoğraf doğrulaması tamamlanamadı. Lütfen yeniden dene.", "Photo verification could not be completed. Please try again."),
        ),
      );
    },
  });

  useEffect(
    () => () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  // Görev sırası: kamera açıkken her görevde hareket algılanınca (veya süre dolunca) kare çekilir ve sıradakine geçilir.
  useEffect(() => {
    if (!cameraOpen || taskIndex < 0 || taskIndex >= tasks.length) return;
    const task = tasks[taskIndex]!;
    const startedAt = Date.now();
    const probe = document.createElement("canvas");
    probe.width = 48;
    probe.height = 36;
    const context = probe.getContext("2d", { willReadFrequently: true } as CanvasRenderingContext2DSettings);
    let baseline: Uint8ClampedArray | null = null;
    let hits = 0;
    let done = false;
    const sample = () => {
      const video = videoRef.current;
      if (!context || !video?.videoWidth) return null;
      context.drawImage(video, 0, 0, probe.width, probe.height);
      return context.getImageData(0, 0, probe.width, probe.height).data;
    };
    const finish = () => {
      if (done) return;
      done = true;
      if (timerRef.current) window.clearInterval(timerRef.current);
      window.setTimeout(() => captureFrame(task.value, () => setTaskIndex((index) => index + 1)), 350);
    };
    timerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      if (elapsed >= TASK_TIMEOUT_MS) return finish();
      if (elapsed < SETTLE_MS) return;
      const current = sample();
      if (!current) return;
      if (!baseline) { baseline = new Uint8ClampedArray(current); return; }
      hits = frameDifference(baseline, current) > MOTION_THRESHOLD ? hits + 1 : 0;
      if (hits >= 2) finish();
    }, SAMPLE_MS);
    return () => { if (timerRef.current) window.clearInterval(timerRef.current); };
  }, [cameraOpen, taskIndex, tasks]);

  // Tüm görevler tamamlanınca kareler tek istekte gönderilir; karar anında gelir.
  useEffect(() => {
    if (taskIndex === tasks.length && framesRef.current.length === tasks.length && !submit.isPending) submit.mutate(framesRef.current);
  }, [taskIndex, tasks.length]);

  async function startCamera() {
    setError("");
    submit.reset();
    framesRef.current = [];
    setTasks(pickVerificationTasks());
    try {
      const stream = await openCamera();
      streamRef.current = stream;
      setCameraOpen(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
      setTaskIndex(0);
    } catch (reason) {
      // 17/10 #15: izin reddi, kamera yokluğu ve politika engeli ayrı ayrı açıklanır.
      setError(cameraErrorMessage(reason instanceof CameraAccessError ? reason.reason : "unknown", language));
    }
  }
  function stopCamera() {
    if (timerRef.current) window.clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraOpen(false);
    setTaskIndex(-1);
  }
  function captureFrame(challenge: ChallengeValue, next: () => void) {
    const video = videoRef.current;
    if (!video?.videoWidth) {
      setError(t("Kamera görüntüsü alınamadı. Lütfen yeniden dene.", "The camera image could not be read. Please try again."));
      return stopCamera();
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) return;
      framesRef.current = [...framesRef.current, { challenge, blob }];
      next();
    }, "image/jpeg", 0.9);
  }
  const status = verification.data;
  if (status?.verified)
    return (
      <section className="admin-form verification-panel is-verified">
        <BadgeCheck size={38} />
        <div>
          <h2>{t("Profilin doğrulandı", "Your profile is verified")}</h2>
          <p>
            {t("Mavi tik herkese açık profilinde görünür. Doğrulama: ", "The blue tick is visible on your public profile. Verification: ")}
            {status.request?.provider === "development_simulator"
              ? t("geliştirme simülasyonu", "development simulation")
              : t("yüz ve canlılık kontrolü", "face and liveness check")}
            .
          </p>
        </div>
      </section>
    );
  if (status && !status.eligible)
    return (
      <section className="admin-form verification-panel">
        <ShieldCheck size={34} />
        <div>
          <h2>{t("Kurumsal hesap doğrulaması", "Business account verification")}</h2>
          <p>
            {t("Kurumsal profiller mavi tiki ", "Business profiles receive the blue tick after completing the ")}<Link to="/finance/kyc">{t("KYB / KYC süreci", "KYB / KYC process")}</Link>{t("ni tamamladıktan sonra alır.", ".")}
          </p>
        </div>
      </section>
    );
  const unavailable = status?.automaticAvailable === false;
  const running = cameraOpen && taskIndex >= 0 && taskIndex < tasks.length;

  return (
    <section className="admin-form verification-flow">
      <div className="section-header compact">
        <div>
          <h2>{t("Fotoğrafını doğrula", "Verify your photo")}</h2>
          <p className="form-help">
            {t("Kamerayı aç ve ekranda sırayla verilen hareket görevlerini yap. Her görev tamamlanınca bir sonrakine otomatik geçilir; sonuç birkaç saniye içinde otomatik verilir ve mavi tik alırsın.", "Open the camera and perform the movement tasks shown one after another. Each completed task moves on to the next automatically; the result is decided automatically within seconds and you receive a blue tick.")}
          </p>
        </div>
        <ShieldCheck size={34} />
      </div>
      <div className="verification-privacy">
        <strong>{t("Gizlilik", "Privacy")}</strong>
        <span>
          {t("Kamera kareleri yalnızca otomatik doğrulama için kullanılır ve profilinde yayınlanmaz.", "Camera frames are used only for the automatic check and are never published on your profile.")}
        </span>
      </div>
      <ol className="verification-tasks" aria-label={t("Hareket görevleri", "Movement tasks")}>
        {tasks.map((task, index) => (
          <li className={index < taskIndex ? "is-done" : index === taskIndex && running ? "is-active" : ""} key={task.value}>
            {index < taskIndex ? <Check aria-hidden={true} size={16}/> : <span aria-hidden={true}>{index + 1}</span>}
            {task[language]}
          </li>
        ))}
      </ol>
      {cameraOpen ? (
        <div className="verification-camera">
          <video muted playsInline ref={videoRef} />
          <div>
            <p className="verification-current-task" role="status">
              {running
                ? <><strong>{t(`Görev ${taskIndex + 1}/${tasks.length}:`, `Task ${taskIndex + 1}/${tasks.length}:`)}</strong> {tasks[taskIndex]![language]}</>
                : t("Doğrulanıyor…", "Verifying…")}
            </p>
            <button className="ghost-action" disabled={submit.isPending} onClick={stopCamera} type="button">
              {t("Vazgeç", "Cancel")}
            </button>
          </div>
        </div>
      ) : (
        <button
          className="primary-action"
          disabled={unavailable || submit.isPending}
          onClick={() => void startCamera()}
          type="button"
        >
          <Camera size={18} /> {t("Kamerayı aç", "Open camera")}
        </button>
      )}
      {unavailable ? <p className="form-help">{t("Otomatik profil doğrulaması şu anda kullanılamıyor. Lütfen daha sonra tekrar dene.", "Automatic profile verification is currently unavailable. Please try again later.")}</p> : null}
      {status?.request?.status === "rejected" && !cameraOpen ? (
        <p className="form-error">
          {t("Önceki kontrol başarısız: ", "Previous check failed: ")}
          {status.request.decisionReason ??
            t("Görevleri yeniden yaparak tekrar deneyebilirsin.", "You can try again by repeating the tasks.")}
        </p>
      ) : null}
      {error ? <p className="form-error">{error}</p> : null}
    </section>
  );
}
