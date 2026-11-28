import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useId, useRef, useState } from "react";
import { geocodeAddress } from "../lib/api";
import { keepMapSized } from "../lib/mapResize";
import { useLanguage } from "../lib/i18n";

type Props = {
  addressName: string;
  latitudeName?: string;
  longitudeName?: string;
  defaultAddress?: string;
  defaultLatitude?: number | null;
  defaultLongitude?: number | null;
};

export function LocationPicker({ addressName, latitudeName = "latitude", longitudeName = "longitude", defaultAddress = "", defaultLatitude, defaultLongitude }: Props) {
  const { language } = useLanguage();
  const addressId = useId();
  const initialLat = defaultLatitude ?? 41.0082;
  const initialLon = defaultLongitude ?? 28.9784;
  const [address, setAddress] = useState(defaultAddress);
  const [latitude, setLatitude] = useState(initialLat);
  const [longitude, setLongitude] = useState(initialLon);
  // 28/11 #34: harita varsayılan merkezde (İstanbul) açılır ama kullanıcı konum seçmedikçe koordinat gönderilmez;
  // aksi hâlde yeri belirtilmemiş etkinlik/mekânlar İstanbul koordinatıyla kaydedilip kartlarda "13 km" gibi uzaklık gösteriyordu.
  const [pinned, setPinned] = useState(defaultLatitude != null && defaultLongitude != null);
  const [searching, setSearching] = useState(false);
  const [message, setMessage] = useState("");
  const mapElement = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);

  useEffect(() => {
    if (!mapElement.current || mapRef.current) return;
    const map = L.map(mapElement.current, { scrollWheelZoom: true }).setView([initialLat, initialLon], 14);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap contributors", maxZoom: 19 }).addTo(map);
    const icon = L.divIcon({ className: "location-picker-pin", html: "<span>●</span>", iconAnchor: [12, 24], iconSize: [24, 24] });
    const marker = L.marker([initialLat, initialLon], { draggable: true, icon }).addTo(map);
    const update = (lat: number, lon: number) => { setPinned(true); setLatitude(Number(lat.toFixed(7))); setLongitude(Number(lon.toFixed(7))); marker.setLatLng([lat, lon]); };
    marker.on("dragend", () => { const point = marker.getLatLng(); update(point.lat, point.lng); });
    map.on("click", (event) => update(event.latlng.lat, event.latlng.lng));
    mapRef.current = map;
    markerRef.current = marker;
    // 26/11 #109, #110: harita gizli adımda kurulduğunda adım açılınca boyutu yeniden hesaplanır.
    const stopResize = keepMapSized(map, mapElement.current, () => map.setView(marker.getLatLng(), map.getZoom(), { animate: false }));
    return () => { stopResize(); map.remove(); mapRef.current = null; markerRef.current = null; };
  }, [initialLat, initialLon]);

  function move(lat: number, lon: number, zoom = 16) {
    setPinned(true);
    setLatitude(Number(lat.toFixed(7)));
    setLongitude(Number(lon.toFixed(7)));
    markerRef.current?.setLatLng([lat, lon]);
    mapRef.current?.setView([lat, lon], zoom);
  }

  function parseCoordinates(value: string) {
    const match = value.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
    if (!match) return false;
    const lat = Number(match[1]); const lon = Number(match[2]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
    move(lat, lon);
    setMessage(language === "tr" ? "Koordinatlar haritada işaretlendi." : "Coordinates marked on the map.");
    return true;
  }

  async function locateAddress() {
    if (!address.trim() || parseCoordinates(address)) return;
    setSearching(true); setMessage("");
    try {
      const result = await geocodeAddress(address.trim(), language);
      if (!result.found || result.latitude === undefined || result.longitude === undefined) { setMessage(language === "tr" ? "Adres bulunamadı; pini elle taşıyabilirsiniz." : "Address not found; you can move the pin manually."); return; }
      move(result.latitude, result.longitude);
      setMessage(language === "tr" ? "Adres haritada işaretlendi; gerekirse pini taşıyabilirsiniz." : "Address marked on the map; move the pin if needed.");
    } catch { setMessage(language === "tr" ? "Adres aranamadı; pini elle taşıyabilirsiniz." : "The address could not be searched; move the pin manually."); }
    finally { setSearching(false); }
  }

  return <div className="location-picker"><label htmlFor={addressId}>{language === "tr" ? "Adres (veya enlem boylam)" : "Address (or latitude, longitude)"}</label><span className="location-picker-address"><input id={addressId} maxLength={240} name={addressName} onBlur={() => { if (!parseCoordinates(address)) void locateAddress(); }} onChange={(event) => setAddress(event.target.value)} placeholder={language === "tr" ? "Adres veya 41.0082, 28.9784" : "Address or 41.0082, 28.9784"} value={address}/><button disabled={searching} onClick={() => void locateAddress()} type="button">{searching ? language === "tr" ? "Aranıyor…" : "Searching…" : language === "tr" ? "Haritada bul" : "Find on map"}</button></span><div className="location-picker-map" ref={mapElement}/><input name={latitudeName} type="hidden" value={pinned ? latitude : ""}/><input name={longitudeName} type="hidden" value={pinned ? longitude : ""}/><small>{message || (language === "tr" ? "Adresten otomatik konum bulabilir, haritaya tıklayabilir veya pini sürükleyebilirsiniz." : "Find the location from the address automatically, click the map or drag the pin.")}</small></div>;
}
