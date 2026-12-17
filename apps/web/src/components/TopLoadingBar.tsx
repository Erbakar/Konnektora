import { useIsFetching } from "@tanstack/react-query";
import { useEffect, useState } from "react";

/**
 * 15/12 #9: adres çubuğu ile sayfa arasındaki ince yükleme çizgisi kurumsal yeşil renktedir.
 * Tarayıcının kendi çizgisinin rengi sayfadan değiştirilemediği için uygulama kendi çizgisini gösterir:
 * sayfa geçişinde (kod parçası yüklenirken) ve henüz verisi gelmemiş bir istek sürerken.
 * Arka planda yapılan yenilemeler (bildirim yoklaması vb.) çizgiyi göstermez.
 */
export function TopLoadingStrip({ active = true }: { active?: boolean }) {
  // Kısa yüklemelerde yanıp sönmesin diye çizgi 150 ms gecikmeyle görünür.
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!active) { setVisible(false); return; }
    const timer = window.setTimeout(() => setVisible(true), 150);
    return () => window.clearTimeout(timer);
  }, [active]);
  if (!visible) return null;
  return <div aria-hidden="true" className="top-loading-bar"><span/></div>;
}

export function QueryLoadingBar() {
  const pendingFirstLoads = useIsFetching({ predicate: (query) => query.state.status === "pending" });
  return <TopLoadingStrip active={pendingFirstLoads > 0}/>;
}
