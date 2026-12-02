import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { RichText, richTextPlainText } from "./RichText";
import { sortByNameAZ, truncateLabel, truncateText } from "../lib/feedFilters";

/**
 * 28/11 #20: Akış kartlarında uzun ileti kesildiği yerde "…" ile biter; hemen yanında yeşil "Daha fazla" bağlantısı
 * (düğme değil) bulunur. Bağlantıya dokununca "…" kaybolur ve metnin kalanı gösterilir.
 */
export function FeedExpandableText({ text, limit = 300, language, className = "post-copy", after }: { text: string; limit?: number; language: "tr" | "en"; className?: string; after?: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const plain = richTextPlainText(text);
  const short = truncateText(plain, limit);
  const toggle = (event: { preventDefault: () => void }) => { event.preventDefault(); setExpanded((value) => !value); };
  if (!short.truncated) return <span className={className}><RichText text={text}/>{after}</span>;
  return <span className={className}>
    <RichText text={expanded ? plain : short.text}/>{expanded ? null : "…"}{" "}
    <a className="feed-more-link" href="#" aria-expanded={expanded} onClick={toggle}>{expanded ? language === "tr" ? "Daha az" : "Show less" : language === "tr" ? "Daha fazla" : "Show more"}</a>
    {after}
  </span>;
}

/** Etiket listesi: ilk `limit` etiketten sonra "…" ve yeşil "Daha fazla" bağlantısı (28/11 #20). */
export function FeedExpandableTags<T extends { id: string }>({ tags, limit = 5, language, renderTag }: { tags: T[]; limit?: number; language: "tr" | "en"; renderTag: (tag: T, index: number) => ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const truncated = tags.length > limit;
  const visible = truncated && !expanded ? tags.slice(0, limit) : tags;
  return <div className="activity-tags">
    {visible.map((tag, index) => renderTag(tag, index))}
    {truncated ? <>{expanded ? null : "…"}{" "}<a className="feed-more-link" href="#" aria-expanded={expanded} onClick={(event) => { event.preventDefault(); setExpanded((value) => !value); }}>{expanded ? language === "tr" ? "Daha az" : "Show less" : language === "tr" ? "Daha fazla" : "Show more"}</a></> : null}
  </div>;
}

export type FeedGuestListOption = { id: string; name: string };

/**
 * 28/11 #17: "Guest list" sekmesinin listesi. Sekmeye dokunulduğunda açık gelir; kullanıcının oluşturduğu ve
 * kendisiyle paylaşılan listeler A–Z sıralanır, uzun adlar "…" ile kısaltılır.
 */
export function FeedGuestListPicker({ lists, value, onChange, open, onOpenChange, loading, language }: { lists: FeedGuestListOption[]; value: string | null; onChange: (id: string) => void; open: boolean; onOpenChange: (open: boolean) => void; loading?: boolean; language: "tr" | "en" }) {
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const sorted = sortByNameAZ(lists);
  const selected = sorted.find((list) => list.id === value) ?? null;
  const placeholder = language === "tr" ? "Guest list seçiniz..." : "Select a guest list...";
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (root.current && event.target instanceof Node && !root.current.contains(event.target) && !(event.target instanceof Element && event.target.closest("[data-guest-list-tab]"))) onOpenChange(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") onOpenChange(false); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open, onOpenChange]);
  useEffect(() => {
    if (open) root.current?.querySelector<HTMLElement>("[role=option][aria-selected=true], [role=option]")?.focus({ preventScroll: true });
  }, [open]);
  return <div className="feed-guest-list-picker" ref={root}>
    <button aria-controls={listId} aria-expanded={open} aria-haspopup="listbox" className={`feed-guest-list-trigger ${selected ? "" : "is-placeholder"}`} onClick={() => onOpenChange(!open)} title={selected?.name} type="button">
      <span>{selected ? truncateLabel(selected.name) : placeholder}</span><ChevronDown aria-hidden="true" size={17}/>
    </button>
    {open ? <ul aria-label={placeholder} className="feed-guest-list-options" id={listId} role="listbox">
      {loading ? <li className="feed-guest-list-empty">{language === "tr" ? "Guest List'ler yükleniyor…" : "Loading guest lists…"}</li> : !sorted.length ? <li className="feed-guest-list-empty">{language === "tr" ? "Henüz oluşturduğun ya da seninle paylaşılan bir Guest List yok." : "You have no own or shared guest lists yet."}</li> : sorted.map((list) => <li
        aria-selected={list.id === value}
        key={list.id}
        onClick={() => { onChange(list.id); onOpenChange(false); }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onChange(list.id); onOpenChange(false); }
          if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); const sibling = (event.key === "ArrowDown" ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling) as HTMLElement | null; sibling?.focus(); }
        }}
        role="option"
        tabIndex={0}
        title={list.name}
      ><span>{truncateLabel(list.name)}</span>{list.id === value ? <Check aria-hidden="true" size={16}/> : null}</li>)}
    </ul> : null}
  </div>;
}
