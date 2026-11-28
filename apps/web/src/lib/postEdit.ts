import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { ContentPollSummary } from "./api";
import { pollDraftInput, type PollDraft } from "../components/ContentPoll";

/**
 * 28/11 #2, #3, #4: Etkinlik / Mekân / İlgi Alanı detayındaki ana gönderi "Düzenle" ile ana gönderi kutusunda
 * düzenlenir: metin kutuya dolar, mevcut medyalar yükleme önizlemesi gibi listelenir (kaldırılabilir, yenisi
 * eklenebilir) ve (etkinlik / mekânda) anket düzenlenebilir. Değişiklikler "Kaydet" ile birlikte uygulanır;
 * "Vazgeç" hiçbir şeyi değiştirmez.
 */
export type EditableMedia = { id: string; type: string; url: string; caption?: string | null };
export type PostEditTarget = { id: string; body: string; media?: EditableMedia[] | null; poll?: ContentPollSummary | null };

const pad = (value: number) => String(value).padStart(2, "0");
/** ISO zamanı `datetime-local` girişinin yerel biçimine çevirir. */
export function toDateTimeLocal(iso: string | null | undefined) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Mevcut anketten düzenleme taslağı; katılımcıların eklediği açık uçlu cevaplar listede gösterilmez (API korur). */
export function pollDraftFromSummary(poll: ContentPollSummary): PollDraft {
  const options = poll.options.filter((option) => !option.isOpenAnswer).map((option) => option.label);
  return {
    question: poll.question,
    options: options.length >= 2 ? options : [...options, ...Array.from({ length: 2 - options.length }, () => "")],
    allowMultiple: poll.allowMultiple,
    maxChoices: poll.allowMultiple ? poll.maxChoices : 2,
    allowOpenAnswer: poll.allowOpenAnswer,
    audience: poll.audience === "participants" ? "participants" : "everyone",
    closesAt: toDateTimeLocal(poll.customClosesAt),
  };
}

/** Gönderi metni anket sorusunun aynısıysa (anketli gönderi) kutuya boş gelir; soru tekrar yazılmaz. */
export function editableBody(target: PostEditTarget) {
  return target.poll && target.body.trim() === target.poll.question.trim() ? "" : target.body;
}

export type PollEditAction = "none" | "create" | "update" | "delete";

/** Kaydet'te yapılacak işlemler: metin (değişmediyse null), silinecek medyalar ve anket işlemi. */
export function planPostEdit(target: PostEditTarget, draft: { body: string; keptMediaIds: string[]; poll: PollDraft | null; pollEnabled: boolean }) {
  const text = draft.body.trim() || (draft.pollEnabled && draft.poll ? draft.poll.question.trim() : "");
  const keep = new Set(draft.keptMediaIds);
  const removeMediaIds = (target.media ?? []).filter((item) => !keep.has(item.id)).map((item) => item.id);
  let pollAction: PollEditAction = "none";
  if (draft.pollEnabled) {
    if (target.poll && !draft.poll) pollAction = "delete";
    else if (!target.poll && draft.poll) pollAction = "create";
    else if (target.poll && draft.poll && JSON.stringify(pollDraftInput(draft.poll)) !== JSON.stringify(pollDraftInput(pollDraftFromSummary(target.poll)))) pollAction = "update";
  }
  return { body: text === target.body.trim() ? null : text, removeMediaIds, pollAction };
}

/** Anket doğrulamasında değişmeyen (geçmişte kalmış olabilecek) kapanma zamanı yeniden denetlenmez. */
export function pollDraftForValidation(draft: PollDraft, original: ContentPollSummary | null | undefined) {
  return original && draft.closesAt && draft.closesAt === toDateTimeLocal(original.customClosesAt) ? { ...draft, closesAt: "" } : draft;
}

export type PostEditorApi = {
  updateBody: (id: string, body: string) => Promise<unknown>;
  deleteMedia: (id: string, mediaId: string) => Promise<unknown>;
  uploadMedia: (id: string, file: File, onProgress: (percent: number) => void) => Promise<unknown>;
  createPoll?: (id: string, poll: PollDraft) => Promise<unknown>;
  updatePoll?: (id: string, poll: PollDraft) => Promise<unknown>;
  deletePoll?: (id: string) => Promise<unknown>;
  onSaved?: (id: string) => Promise<unknown> | void;
};

/** Ana gönderi kutusunun düzenleme durumu; yeniden denemede yapılmış adımlar tekrarlanmaz. */
export function usePostEditor(api: PostEditorApi) {
  const [target, setTarget] = useState<PostEditTarget | null>(null);
  const [body, setBody] = useState("");
  const [keptMedia, setKeptMedia] = useState<EditableMedia[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const filesRef = useRef<File[]>(files);
  filesRef.current = files;
  const [poll, setPoll] = useState<PollDraft | null>(null);
  const [progress, setProgress] = useState<ReadonlyMap<File, number>>(new Map());
  const done = useRef<{ id: string; body: string | null; removed: Set<string>; uploaded: Set<File>; poll: boolean } | null>(null);
  const pollEnabled = Boolean(api.createPoll && api.updatePoll && api.deletePoll);
  const start = (next: PostEditTarget) => {
    setTarget(next);
    setBody(editableBody(next));
    setKeptMedia(next.media ?? []);
    setFiles([]);
    setPoll(next.poll ? pollDraftFromSummary(next.poll) : null);
    setProgress(new Map());
    done.current = null;
  };
  const cancel = () => { setTarget(null); setBody(""); setKeptMedia([]); setFiles([]); setPoll(null); setProgress(new Map()); done.current = null; };
  const save = useMutation({
    mutationFn: async () => {
      if (!target) return null;
      const plan = planPostEdit(target, { body, keptMediaIds: keptMedia.map((item) => item.id), poll, pollEnabled });
      const step = done.current?.id === target.id ? done.current : { id: target.id, body: null, removed: new Set<string>(), uploaded: new Set<File>(), poll: false };
      done.current = step;
      // Sıra: önce eklenenler (anket, yeni medya), sonra metin, en son kaldırılanlar — metni boşaltılan
      // gönderi kayıt anında medyasız / anketsiz kalmaz.
      if (!step.poll && plan.pollAction === "create" && poll) { await api.createPoll!(target.id, poll); step.poll = true; }
      if (!step.poll && plan.pollAction === "update" && poll) { await api.updatePoll!(target.id, poll); step.poll = true; }
      const uploaded = step.uploaded;
      setProgress(new Map([...uploaded].map((file) => [file, 100])));
      for (let file = filesRef.current.find((item) => !uploaded.has(item)); file; file = filesRef.current.find((item) => !uploaded.has(item))) {
        const current = file;
        await api.uploadMedia(target.id, current, (percent) => setProgress((map) => new Map(map).set(current, percent)));
        uploaded.add(current);
        setProgress((map) => new Map(map).set(current, 100));
      }
      if (plan.body !== null && step.body !== plan.body) { await api.updateBody(target.id, plan.body); step.body = plan.body; }
      if (!step.poll && plan.pollAction === "delete") { await api.deletePoll!(target.id); step.poll = true; }
      for (const mediaId of plan.removeMediaIds) {
        if (step.removed.has(mediaId)) continue;
        await api.deleteMedia(target.id, mediaId);
        step.removed.add(mediaId);
      }
      return target.id;
    },
    onError: () => setProgress(new Map()),
    onSuccess: async (id) => {
      if (!id) return;
      cancel();
      await api.onSaved?.(id);
    },
  });
  const removeKept = (mediaId: string) => setKeptMedia((items) => items.filter((item) => item.id !== mediaId));
  const isEmpty = !body.trim() && !keptMedia.length && !files.length && !(pollEnabled && poll);
  return { target, body, setBody, keptMedia, removeKept, files, setFiles, poll, setPoll, progress, start, cancel, save, saving: save.isPending, isEmpty, pollEnabled };
}

/** Düzenleme başlayınca ana gönderi kutusuna kaydırır ve metin kutusuna odaklanır. */
export function focusComposer(form: HTMLElement | null) {
  window.requestAnimationFrame(() => {
    form?.scrollIntoView?.({ behavior: "smooth", block: "center" });
    const field = form?.querySelector("textarea");
    field?.focus({ preventScroll: true });
    if (field) field.setSelectionRange(field.value.length, field.value.length);
  });
}
