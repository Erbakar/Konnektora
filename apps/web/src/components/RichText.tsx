import { Fragment } from "react";
import { Link } from "react-router-dom";
import { parseRichText } from "@konnektora/shared";

/** HTML içerikli metni RichText'in gösterdiği düz metne çevirir (kısaltma hesapları için de kullanılır). */
export function richTextPlainText(text: string) {
  return /<[^>]+>/.test(text)
    ? new DOMParser()
        .parseFromString(
          text
            .replace(/<br\s*\/?>/gi, "\n")
            .replace(/<\/(?:p|div|h[1-6]|li)>/gi, "$&\n"),
          "text/html",
        )
        .body.textContent?.trim() ?? text
    : text;
}

export function RichText({ text, hideEmbeddableUrls = false }: { text: string; hideEmbeddableUrls?: boolean }) {
  const plainText = richTextPlainText(text);
  const displayText = hideEmbeddableUrls
    ? plainText.replace(/https?:\/\/[^\s]+/gi, (match, offset: number, source: string) => {
        const url = match.replace(/[),.!?;:]+$/g, "");
        const before = source.slice(0, offset);
        const insideNamedLink = ((before.match(/""/g)?.length ?? 0) % 2 === 1) || ((before.match(/“”/g)?.length ?? 0) % 2 === 1);
        if (insideNamedLink) return match;
        return /(?:youtu\.be|youtube\.com|soundcloud\.com)\//i.test(url) ? "" : match;
      }).replace(/[ \t]{2,}/g, " ").trim()
    : plainText;

  return <>{parseRichText(displayText).map((token, index) => {
    if (token.type === "mention" || token.type === "tag") return <Link className="rich-text-link" key={index} to={token.href!}>{token.text}</Link>;
    if (token.type === "email") return <a className="rich-text-link" key={index} href={token.href}>{token.text}</a>;
    if (token.type === "url") {
      if (hideEmbeddableUrls && /(?:youtu\.be|youtube\.com|soundcloud\.com)\//i.test(token.href ?? token.text)) return null;
      return <a className="rich-text-link" key={index} href={token.href} rel="noopener noreferrer" target="_blank">{token.text}</a>;
    }
    return <Fragment key={index}>{token.text}</Fragment>;
  })}</>;
}
