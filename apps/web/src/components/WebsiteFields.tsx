import { useState } from "react";

export const MAX_PROFILE_WEBSITES = 4;

/** 28/11 #54: dolu alanların ardından (en fazla 4 alana kadar) tek bir boş alan bırakır. */
export function visibleWebsiteSlots(values: string[]) {
  const next = [...values];
  const blank = (index: number) => !(next[index] ?? "").trim();
  while (next.length > 1 && blank(next.length - 1) && blank(next.length - 2)) next.pop();
  if (!next.length) next.push("");
  if (!blank(next.length - 1) && next.length < MAX_PROFILE_WEBSITES) next.push("");
  return next.slice(0, MAX_PROFILE_WEBSITES);
}

/** "ornek.com" gibi şemasız adreslere https:// eklenir; boşlar ve tekrarlar atılır. */
export function normalizeWebsiteInputs(values: string[]) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    if (!value) continue;
    const url = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    if (seen.has(url.toLowerCase())) continue;
    seen.add(url.toLowerCase());
    result.push(url);
  }
  return result.slice(0, MAX_PROFILE_WEBSITES);
}

/** 28/11 #54: "Profili düzenle"de 1–4 web sitesi; son alana yazıldıkça yeni boş alan açılır. */
export function WebsiteFields({ initial, label }: { initial: string[]; label: string }) {
  const [values, setValues] = useState(() => visibleWebsiteSlots(initial));
  return (
    <fieldset className="website-fields">
      <legend>{label}</legend>
      {values.map((value, index) => (
        <input
          aria-label={`${label} ${index + 1}`}
          inputMode="url"
          key={index}
          name="websites"
          onChange={(event) => {
            const next = [...values];
            next[index] = event.target.value;
            setValues(visibleWebsiteSlots(next));
          }}
          placeholder="ornek.com"
          type="text"
          value={value}
        />
      ))}
    </fieldset>
  );
}
