import { useCallback, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";

/** 15/12 #5: Medya penceresinde gösterilen her medyanın kendi adresi olur: `?media=<medya id>`. */
export const MEDIA_URL_PARAM = "media";

/** Sayfa adresinden `media` parametresini çıkarır (kaydırma vb. için "aynı sayfa mı" karşılaştırması). */
export function searchWithoutMedia(search: string) {
  const params = new URLSearchParams(search);
  params.delete(MEDIA_URL_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

export function mediaSearch(search: string, mediaId: string | null) {
  const params = new URLSearchParams(search);
  if (mediaId) params.set(MEDIA_URL_PARAM, mediaId);
  else params.delete(MEDIA_URL_PARAM);
  const next = params.toString();
  return next ? `?${next}` : "";
}

type IndexUpdate = number | null | ((current: number | null) => number | null);

/**
 * Medya penceresinin açık olduğu sırayı adres çubuğuyla eşler.
 * - Açılınca adrese `?media=<id>` eklenir (geri tuşu pencereyi kapatır).
 * - İleri/geri geçişte adres yerinde güncellenir (geçmişe yeni kayıt eklenmez).
 * - Kapatınca parametre kaldırılır.
 * - Sayfa `?media=<id>` ile açılırsa ve id bu listedeyse pencere o medyada açılır.
 */
export function useMediaUrlIndex(items: ReadonlyArray<{ id: string }> | undefined): [number | null, (next: IndexUpdate) => void] {
  const location = useLocation();
  const navigate = useNavigate();
  const pushedRef = useRef(false);
  const paramId = new URLSearchParams(location.search).get(MEDIA_URL_PARAM);
  const found = paramId && items ? items.findIndex((item) => item.id === paramId) : -1;
  const index = found >= 0 ? found : null;
  const setIndex = useCallback((next: IndexUpdate) => {
    const resolved = typeof next === "function" ? next(index) : next;
    const nextId = resolved === null ? null : items?.[resolved]?.id ?? null;
    const target = { pathname: location.pathname, search: mediaSearch(location.search, nextId), hash: location.hash };
    if (nextId && index === null) {
      pushedRef.current = true;
      navigate(target, { preventScrollReset: true, state: location.state });
      return;
    }
    if (!nextId && pushedRef.current) {
      pushedRef.current = false;
      navigate(-1);
      return;
    }
    pushedRef.current = nextId ? pushedRef.current : false;
    navigate(target, { replace: true, preventScrollReset: true, state: location.state });
  }, [index, items, location.hash, location.pathname, location.search, location.state, navigate]);
  return [index, setIndex];
}
