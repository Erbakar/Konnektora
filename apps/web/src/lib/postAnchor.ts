import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/**
 * 28/11 #12–#14: gönderi çapası. Etkinlik / mekân / etiket detay sayfalarındaki her gönderi `id="post-<gönderiId>"`
 * taşır; `<detay yolu>#post-<gönderiId>` bağlantısı açıldığında sayfa o gönderiye kayar ve gönderi kısa süre vurgulanır.
 */
export const POST_ANCHOR_PREFIX = "post-";

export function postAnchorId(postId: string) {
  return `${POST_ANCHOR_PREFIX}${postId}`;
}

export function postAnchorHref(href: string, postId: string) {
  return `${href.split("#")[0]}#${postAnchorId(postId)}`;
}

/** Konum hash'i `#post-<id>` ise ve liste hazırsa ilgili gönderiye kayar; geç yüklenen görseller için bir kez yeniden hizalar. */
export function usePostAnchorScroll(ready: boolean) {
  const location = useLocation();
  useEffect(() => {
    // `#post-<id>` ya da (bildirim bağlantılarındaki) `?post=<id>` biçimi desteklenir.
    const queryPost = new URLSearchParams(location.search).get("post");
    if (!ready || (!location.hash.startsWith(`#${POST_ANCHOR_PREFIX}`) && !queryPost)) return;
    let id = location.hash.startsWith(`#${POST_ANCHOR_PREFIX}`) ? location.hash.slice(1) : postAnchorId(queryPost ?? "");
    try { id = decodeURIComponent(id); } catch { /* ham değer kullanılır */ }
    let cancelled = false;
    let attempts = 0;
    const timers: number[] = [];
    const scroll = () => {
      if (cancelled) return;
      const element = document.getElementById(id);
      if (!element) {
        if (attempts++ < 20) timers.push(window.setTimeout(scroll, 150));
        return;
      }
      element.scrollIntoView?.({ block: "center" });
      element.classList.add("post-anchor-highlight");
      timers.push(window.setTimeout(() => element.classList.remove("post-anchor-highlight"), 2400));
      // Üstteki görseller sonradan yüklenip yerleşimi kaydırırsa gönderi yeniden ortalanır.
      timers.push(window.setTimeout(() => { if (!cancelled) document.getElementById(id)?.scrollIntoView?.({ block: "center" }); }, 700));
    };
    const frame = window.requestAnimationFrame(scroll);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [ready, location.hash, location.pathname, location.search]);
}
