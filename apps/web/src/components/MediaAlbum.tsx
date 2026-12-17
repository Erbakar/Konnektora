import { useEffect, useRef, useState } from "react";
import { useMediaUrlIndex } from "../lib/mediaUrl";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Crop, Download, Flag, ImagePlus, Images, Pencil, Trash2, UserRound, X } from "lucide-react";
import { deleteContentMedia, getUserSession, replaceMediaFile, resolveMediaUrl, updateMediaCaption, uploadContentMedia } from "../lib/api";
import { cropImage, rotateImageRight } from "../lib/imageEdit";
import { getServiceErrorMessage } from "../lib/serviceErrors";
import { useLanguage } from "../lib/i18n";
import { ReportDialog } from "./ReportDialog";
import { VideoPlayOverlay } from "./VideoPlayOverlay";
import { applyVideoVolume, rememberVideoVolume } from "../lib/videoVolume";
import { firstNewMediaIndex } from "../lib/mediaSelection";

type Media = { id: string; type: string; url: string; caption?: string | null };

/**
 * Lightbox "Aksiyonlar" menüsünün bağlamı (07/11 #18).
 * - event/place: resmî etkinlik/mekân albümü, canManage = kurucu/yönetici
 * - profile: profil albümü, canManage = profil sahibi
 * - post: ileti/yorum albümü, canManage = ileti sahibi
 */
export type MediaViewerActions = {
  kind: "event" | "place" | "profile" | "post";
  canManage: boolean;
  avatarMediaId?: string | null;
  onUpload?: (files: File[]) => Promise<unknown>;
  onMakeAvatar?: (mediaId: string) => Promise<unknown>;
  onEditAlbum?: () => void;
  onDelete?: (mediaId: string) => Promise<unknown>;
  /** 23/11 #58: albüm hedefi (açıklama, döndür, kırp için) ve değişiklik sonrası yenileme */
  target?: { type: string; id: string };
  onChanged?: () => Promise<unknown> | void;
};

const CAPTION_LIMIT = 30;

const VIEWER_OPEN_CLASS = "media-viewer-open";

export function MediaViewer({ items, index, onChange, onClose, reportTargetType = "media", alt = "", actions }: { alt?: string; reportTargetType?: "media" | "event" | "place"; items: Media[]; index: number; onChange: (index: number) => void; onClose: () => void; actions?: MediaViewerActions }) {
  const { language } = useLanguage();
  const tr = language === "tr";
  const [report, setReport] = useState(false);
  const [numbersOpen, setNumbersOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const numberList = useRef<HTMLUListElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const item = items[index];
  const viewer = getUserSession();
  const [captionEditing, setCaptionEditing] = useState(false);
  const [captionDraft, setCaptionDraft] = useState("");
  const [localCaptions, setLocalCaptions] = useState<Record<string, string | null>>({});
  const [cropping, setCropping] = useState(false);
  const [cropBox, setCropBox] = useState({ x: 0.1, y: 0.1, width: 0.8, height: 0.8 });
  const [versions, setVersions] = useState<Record<string, string>>({});
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const cropFrame = useRef<HTMLDivElement>(null);
  // 28/11 #57: "Resim / video ekle" sonrası lightbox yeni yüklenen medyaların ilkine geçer.
  const uploadBaseline = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!uploadBaseline.current) return;
    const next = firstNewMediaIndex(items, uploadBaseline.current);
    if (next === null) return;
    uploadBaseline.current = null;
    if (next !== index) onChange(next);
  }, [items, index, onChange]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Mobil ve tablette lightbox açıkken tabbar gizlenir (07/11 #16).
    document.body.classList.add(VIEWER_OPEN_CLASS);
    close.current?.focus();
    return () => { document.body.style.overflow = overflow; document.body.classList.remove(VIEWER_OPEN_CLASS); previous?.focus(); };
  }, []);
  useEffect(() => { setError(""); setCaptionEditing(false); setCropping(false); }, [index]);
  useEffect(() => {
    if (!numbersOpen) return;
    numberList.current?.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView?.({ block: "center" });
  }, [numbersOpen]);
  if (!item) return null;
  const canManage = Boolean(viewer && actions?.canManage);
  const isImage = item.type === "image";
  const currentUrl = resolveMediaUrl(versions[item.id] ?? item.url);
  const caption = item.id in localCaptions ? localCaptions[item.id] : item.caption ?? null;
  const canCaption = canManage && Boolean(actions?.target);
  const saveCaption = () => void run(async () => { const text = captionDraft.trim().slice(0, CAPTION_LIMIT); await updateMediaCaption(actions!.target!.type, actions!.target!.id, item.id, text); setLocalCaptions((map) => ({ ...map, [item.id]: text || null })); setCaptionEditing(false); await actions?.onChanged?.(); });
  const startCropDrag = (mode: "move" | "resize") => (event: React.PointerEvent) => {
    event.preventDefault(); event.stopPropagation();
    const frame = cropFrame.current?.getBoundingClientRect(); if (!frame) return;
    const start = { x: event.clientX, y: event.clientY, box: cropBox };
    const move = (moveEvent: PointerEvent) => {
      const dx = (moveEvent.clientX - start.x) / frame.width; const dy = (moveEvent.clientY - start.y) / frame.height;
      setCropBox(mode === "move"
        ? { ...start.box, x: Math.min(Math.max(0, start.box.x + dx), 1 - start.box.width), y: Math.min(Math.max(0, start.box.y + dy), 1 - start.box.height) }
        : { ...start.box, width: Math.min(Math.max(0.1, start.box.width + dx), 1 - start.box.x), height: Math.min(Math.max(0.1, start.box.height + dy), 1 - start.box.y) });
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const avatarLabel = actions?.kind === "profile" ? (tr ? "Profil resmim yap" : "Make my profile picture") : actions?.kind === "event" ? (tr ? "Etkinlik avatarı yap" : "Make event avatar") : actions?.kind === "place" ? (tr ? "Mekân avatarı yap" : "Make place avatar") : "";
  const run = async (task: () => Promise<unknown>) => {
    setActionsOpen(false);
    setBusy(true);
    setError("");
    try { await task(); } catch (failure) { setError(getServiceErrorMessage(failure, tr ? "İşlem tamamlanamadı." : "The action could not be completed.")); } finally { setBusy(false); }
  };
  const menu: Array<{ key: string; label: string; icon: React.ReactNode; onSelect: () => void; danger?: boolean }> = [];
  if (canManage && actions?.onUpload) menu.push({ key: "upload", label: tr ? "Resim / video ekle" : "Add photo / video", icon: <ImagePlus size={16}/>, onSelect: () => { setActionsOpen(false); fileInput.current?.click(); } });
  if (canManage && isImage && actions?.onMakeAvatar && actions.kind !== "post" && actions.avatarMediaId !== item.id) menu.push({ key: "avatar", label: avatarLabel, icon: <UserRound size={16}/>, onSelect: () => void run(() => actions.onMakeAvatar!(item.id)) });
  menu.push({ key: "download", label: tr ? "Medyayı indir" : "Download media", icon: <Download size={16}/>, onSelect: () => { setActionsOpen(false); downloadMedia(item); } });
  // 23/11 #58: "Medyayı indir" altında yöneticiye "Sağa döndür" ve (resimlerde) "Resmi kırp"
  const editable = canManage && Boolean(actions?.target) && isImage;
  if (editable) menu.push({ key: "rotate", label: tr ? "Sağa döndür" : "Rotate right", icon: <RotateRightIcon size={16}/>, onSelect: () => void run(async () => { const file = await rotateImageRight(currentUrl); const updated = await replaceMediaFile(actions!.target!.type, actions!.target!.id, item.id, file); setVersions((map) => ({ ...map, [item.id]: updated.url })); await actions?.onChanged?.(); }) });
  if (editable) menu.push({ key: "crop", label: tr ? "Resmi kırp" : "Crop image", icon: <Crop size={16}/>, onSelect: () => { setActionsOpen(false); setCropBox({ x: 0.1, y: 0.1, width: 0.8, height: 0.8 }); setCropping(true); } });
  if (canManage && actions?.onEditAlbum) menu.push({ key: "edit", label: tr ? "Albümü düzenle" : "Edit album", icon: <Images size={16}/>, onSelect: () => { setActionsOpen(false); actions.onEditAlbum!(); } });
  if (viewer && !canManage) menu.push({ key: "report", label: tr ? "Rapor et" : "Report", icon: <Flag size={16}/>, onSelect: () => { setActionsOpen(false); setReport(true); } });
  if (canManage && actions?.onDelete) menu.push({ key: "delete", label: tr ? "Sil" : "Delete", icon: <Trash2 size={16}/>, danger: true, onSelect: () => { setActionsOpen(false); if (window.confirm(tr ? "Bu medya silinsin mi?" : "Delete this media?")) void run(() => actions.onDelete!(item.id)); } });
  return createPortal(<div className="album-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={dialog} className="album-viewer" role="dialog" aria-modal="true" aria-label={tr ? `Medya ${index + 1} / ${items.length}` : `Media ${index + 1} of ${items.length}`} onMouseDown={event => { const target = event.target as HTMLElement; if (!target.closest(".album-number-picker")) setNumbersOpen(false); if (!target.closest(".album-actions")) setActionsOpen(false); }} onKeyDown={event => {
      if (report) return;
      if (event.key === "Escape") { if (numbersOpen || actionsOpen) { setNumbersOpen(false); setActionsOpen(false); } else onClose(); return; }
      if (numbersOpen || actionsOpen) return;
      if (event.key === "ArrowLeft") onChange((index - 1 + items.length) % items.length);
      if (event.key === "ArrowRight") onChange((index + 1) % items.length);
      if (event.key === "Tab") {
        const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), video[controls], a[href]') ?? []);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}>
      <div className="album-number-picker">
        <button type="button" aria-haspopup="listbox" aria-expanded={numbersOpen} aria-label={tr ? `Medya numarası seç, şu an ${index + 1} / ${items.length}` : `Choose media number, currently ${index + 1} of ${items.length}`} disabled={items.length < 2} onClick={() => setNumbersOpen(open => !open)}>
          <span aria-live="polite">{index + 1} / {items.length}</span>{items.length > 1 ? <ChevronDown size={15}/> : null}
        </button>
        {numbersOpen ? <ul ref={numberList} role="listbox" aria-label={tr ? "Medya numaraları" : "Media numbers"}>
          {items.map((entry, position) => <li key={entry.id} role="option" aria-selected={position === index}><button type="button" className={position === index ? "is-current" : undefined} onClick={() => { onChange(position); setNumbersOpen(false); }}>{position + 1} / {items.length}{position === index ? <Check size={14}/> : null}</button></li>)}
        </ul> : null}
      </div>
      <button ref={close} className="album-close" aria-label={tr ? "Kapat" : "Close"} onClick={onClose}><X/></button>
      <div className="album-media-stage" onTouchStart={(event) => { const touch = event.touches[0]; touchStart.current = touch ? { x: touch.clientX, y: touch.clientY } : null; }} onTouchEnd={(event) => {
        // 23/11 #58: mobilde sağa/sola kaydırarak sayfalama
        const start = touchStart.current; const touch = event.changedTouches[0]; touchStart.current = null;
        if (!start || !touch || cropping || items.length < 2) return;
        const dx = touch.clientX - start.x; const dy = touch.clientY - start.y;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) onChange(dx < 0 ? (index + 1) % items.length : (index - 1 + items.length) % items.length);
      }}>
        {/* 26/11 #83.1: açıklama alanı kalemin yerinde, medyanın hemen üstünde; resmin üzerine binmez */}
        {captionEditing ? <form className="album-caption-form" onSubmit={(event) => { event.preventDefault(); saveCaption(); }}><input autoFocus maxLength={CAPTION_LIMIT} placeholder={tr ? "Açıklama giriniz..." : "Enter a caption..."} value={captionDraft} onChange={(event) => setCaptionDraft(event.target.value)}/><button type="submit" aria-label="OK" disabled={busy}><Check size={16}/></button></form>
          : caption ? <div className="album-caption"><span>{caption}</span>{canCaption && !cropping ? <button type="button" aria-label={tr ? "Açıklamayı düzenle" : "Edit caption"} onClick={() => { setCaptionDraft(caption); setCaptionEditing(true); }}><Pencil size={14}/></button> : null}</div>
          : canCaption && !cropping ? <button type="button" className="album-caption-edit" aria-label={tr ? "Açıklama yaz" : "Write caption"} onClick={() => { setCaptionDraft(""); setCaptionEditing(true); }}><Pencil size={16}/></button> : null}
        {item.type === "video" ? <video key={item.id} ref={applyVideoVolume} onVolumeChange={(event) => rememberVideoVolume(event.currentTarget)} controls autoPlay src={currentUrl}/> : <div className={cropping ? "album-image-frame is-cropping" : "album-image-frame"} ref={cropFrame}><img onClick={() => { if (!cropping && items.length > 1) onChange((index + 1) % items.length); }} style={{ cursor: !cropping && items.length > 1 ? "pointer" : undefined }} alt={alt || (tr ? `Medya ${index + 1} / ${items.length}` : `Media ${index + 1} of ${items.length}`)} src={currentUrl}/>
          {cropping ? <div className="album-crop-box" style={{ left: `${cropBox.x * 100}%`, top: `${cropBox.y * 100}%`, width: `${cropBox.width * 100}%`, height: `${cropBox.height * 100}%` }} onPointerDown={startCropDrag("move")}><span className="album-crop-handle" onPointerDown={startCropDrag("resize")}/></div> : null}
        </div>}
      </div>
      {/* 26/11 #83.2: kırpma onayı belirgin; karartma katmanının altında kalmaz */}
      {cropping ? <div className="album-crop-actions"><span>{tr ? "Kırpılacak alanı sürükleyip boyutlandırın." : "Drag and resize the area to keep."}</span><button type="button" onClick={() => setCropping(false)}>{tr ? "Vazgeç" : "Cancel"}</button><button type="button" className="album-crop-confirm" disabled={busy} onClick={() => void run(async () => { const file = await cropImage(currentUrl, cropBox); const updated = await replaceMediaFile(actions!.target!.type, actions!.target!.id, item.id, file); setVersions((map) => ({ ...map, [item.id]: updated.url })); setCropping(false); await actions?.onChanged?.(); })}><Crop size={16}/>{tr ? "Kırp" : "Crop"}</button></div> : null}
      <footer>
        <div className="album-footer-status">{busy ? <span role="status">{tr ? "İşleniyor…" : "Working…"}</span> : null}{error ? <span className="album-error" role="alert">{error}</span> : null}</div>
        <div>
          <button aria-label={tr ? "Önceki" : "Previous"} disabled={items.length < 2} onClick={() => onChange((index - 1 + items.length) % items.length)}><ChevronLeft/></button>
          <button aria-label={tr ? "Sonraki" : "Next"} disabled={items.length < 2} onClick={() => onChange((index + 1) % items.length)}><ChevronRight/></button>
          <div className="album-actions">
            <button type="button" className="album-actions-toggle" aria-haspopup="menu" aria-expanded={actionsOpen} disabled={busy} onClick={() => setActionsOpen(open => !open)}>{tr ? "Aksiyonlar" : "Actions"}<ChevronDown size={15}/></button>
            {actionsOpen ? <div className="album-actions-menu" role="menu">{menu.map(entry => <button key={entry.key} type="button" role="menuitem" className={entry.danger ? "is-danger" : undefined} onClick={entry.onSelect}>{entry.icon}{entry.label}</button>)}</div> : null}
          </div>
        </div>
      </footer>
      {canManage && actions?.onUpload ? <input ref={fileInput} hidden multiple type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp,video/mp4,video/webm" onChange={event => { const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ""; if (files.length) { uploadBaseline.current = new Set(items.map((entry) => entry.id)); void run(async () => { try { await actions.onUpload!(files); } catch (failure) { uploadBaseline.current = null; throw failure; } }); } }}/> : null}
    </div>
    <ReportDialog open={report} onClose={() => setReport(false)} targetId={item.id} targetType={reportTargetType}/>
  </div>, document.body);
}

/**
 * 28/11 #11: "Sağa döndür" için saat yönünde dönen ok (Material Icons "rotate_right", Apache 2.0);
 * önceki yenile benzeri ikon döndürme olarak anlaşılmıyordu.
 */
export function RotateRightIcon({ size = 16 }: { size?: number }) {
  return <svg aria-hidden="true" data-icon="rotate-right" width={size} height={size} viewBox="0 0 24 24" fill="currentColor"><path d="M15.55 5.55 11 1v3.07C7.06 4.56 4 7.92 4 12s3.05 7.44 7 7.93v-2.02c-2.84-.48-5-2.94-5-5.91s2.16-5.43 5-5.91V10l4.55-4.45zM19.93 11c-.17-1.39-.72-2.73-1.62-3.89l-1.42 1.42c.54.75.88 1.6 1.02 2.47h2.02zM13 17.9v2.02c1.39-.17 2.74-.71 3.9-1.61l-1.44-1.44c-.75.54-1.59.89-2.46 1.03zm3.89-2.42 1.42 1.41c.9-1.16 1.45-2.5 1.62-3.89h-2.02c-.14.87-.48 1.72-1.02 2.48z"/></svg>;
}

function downloadMedia(item: Media) {
  const url = resolveMediaUrl(item.url);
  const name = url.split("?")[0]?.split("/").pop() || `konnektora-${item.id}`;
  void fetch(url).then(response => { if (!response.ok) throw new Error(String(response.status)); return response.blob(); }).then(blob => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }).catch(() => { window.open(url, "_blank", "noopener"); });
}

/** İleti ve yorum albümü. owner verilirse sahibine ekle/sil aksiyonları açılır. */
export function MediaAlbum({ items, owner }: { items: Media[]; owner?: { contentType: "tag_comment" | "event_comment" | "place_comment" | "comment_reply"; contentId: string; ownerId?: string | null; queryKeys?: unknown[][] } }) {
  const [index, setIndex] = useMediaUrlIndex(items);
  const { language } = useLanguage();
  const client = useQueryClient();
  const viewer = getUserSession();
  const refresh = async () => { await Promise.all((owner?.queryKeys ?? []).map(queryKey => client.invalidateQueries({ queryKey }))); };
  const actions: MediaViewerActions | undefined = owner ? {
    kind: "post",
    canManage: Boolean(viewer && (viewer.id === owner.ownerId || ["admin", "super_admin"].includes(viewer.role))),
    onUpload: async files => { for (const file of files) await uploadContentMedia(owner.contentType, owner.contentId, file); await refresh(); },
    onDelete: async mediaId => { await deleteContentMedia(owner.contentType, owner.contentId, mediaId); setIndex(current => current === null || items.length <= 1 ? null : current + 1 < items.length ? current + 1 : current - 1); await refresh(); },
    target: { type: owner.contentType, id: owner.contentId },
    onChanged: refresh,
  } : undefined;
  return <><div className={`post-media-album count-${Math.min(items.length, 4)}`}>{items.slice(0, 4).map((item, i) => <button key={item.id} type="button" aria-label={language === "tr" ? `Medya ${i + 1} / ${items.length}` : `Media ${i + 1} of ${items.length}`} onClick={() => setIndex(i)}>{item.type === "video" ? <><video muted preload="metadata" src={resolveMediaUrl(item.url)}/><VideoPlayOverlay/></> : <img alt="" loading="lazy" src={resolveMediaUrl(item.url)}/>} {i === 3 && items.length > 4 ? <span>+{items.length - 4}</span> : null}</button>)}</div>{index !== null && items[index] ? <MediaViewer items={items} index={index} onChange={setIndex} onClose={() => setIndex(null)} actions={actions}/> : null}</>;
}
