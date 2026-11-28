import { Play } from "lucide-react";
import { useState, type VideoHTMLAttributes } from "react";
import "../styles/nov28-media.css";
import { applyVideoVolume, rememberVideoVolume } from "../lib/videoVolume";

/**
 * 28/11 #8: video küçük resimlerinin ortasında yarı saydam (~%50) "Oynat" ikonu; içeriğin video olduğu
 * bir bakışta anlaşılır. Kapsayıcı `video-thumb-host` sınıfıyla (position: relative) işaretlenir.
 * Tıklamaları engellemez (pointer-events: none).
 */
export function VideoPlayOverlay({ size = 22, label }: { size?: number; label?: string }) {
  return <span className="video-play-overlay" {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })} data-testid="video-play-overlay"><span><Play aria-hidden="true" fill="currentColor" size={size}/></span></span>;
}

/**
 * Oynatma denetimli (controls) satır içi videolar için: ikon oynatılırken gizlenir, durunca geri gelir.
 * Ses tercihi (28/11 #58) burada da uygulanır.
 */
export function VideoWithPlayOverlay({ className, ...props }: VideoHTMLAttributes<HTMLVideoElement>) {
  const [playing, setPlaying] = useState(false);
  return <span className={`video-thumb-host video-play-frame${className ? ` ${className}` : ""}`}>
    <video {...props} ref={applyVideoVolume} onPlay={(event) => { setPlaying(true); props.onPlay?.(event); }} onPause={(event) => { setPlaying(false); props.onPause?.(event); }} onEnded={(event) => { setPlaying(false); props.onEnded?.(event); }} onVolumeChange={(event) => { rememberVideoVolume(event.currentTarget); props.onVolumeChange?.(event); }}/>
    {playing ? null : <VideoPlayOverlay/>}
  </span>;
}
