import { Hash } from "lucide-react";
import { Link } from "react-router-dom";
import { isValidTagName, similarTags, tagNameFromSlug } from "../lib/tagSimilarity";

/**
 * 28/11 #60: var olmayan etiket detay sayfası (ör. gönderide hatalı "bakınız").
 * Başlık "“ad” etiketi bulunamadı."; "Şunu mu demek istediniz:" altında en benzer 10 etiket;
 * ad geçerliyse arama sayfasındaki gibi etiket oluşturma kutusu.
 */
export function TagNotFound({ language, slug, tags }: { language: "tr" | "en"; slug?: string; tags: Array<{ id: string; name: string; slug: string; usageCount?: number }> }) {
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  const name = tagNameFromSlug(slug);
  const suggestions = name ? similarTags(name, tags.filter((item) => item.slug !== slug)) : [];
  return <section className="page empty-state tag-not-found">
    <Hash size={42} />
    <h1>{name ? t(`“${name}” etiketi bulunamadı.`, `The “${name}” tag was not found.`) : t("Etiket bulunamadı.", "Tag not found.")}</h1>
    {suggestions.length ? <nav aria-label={t("Benzer etiketler", "Similar tags")} className="tag-not-found-suggestions">
      <h2>{t("Şunu mu demek istediniz:", "Did you mean:")}</h2>
      <ul>{suggestions.map((item) => <li key={item.id}><Link to={`/tags/${item.slug}`}>#{item.name}</Link></li>)}</ul>
    </nav> : null}
    {isValidTagName(name) ? <div className="tag-not-found-create">
      <p>{t("Dilerseniz böyle bir etiket oluşturabilirsiniz.", "If you like, you can create this tag.")}</p>
      <Link className="primary-action" to={`/tags?create=${encodeURIComponent(name)}`}>{t(`“${name}” etiketini oluştur`, `Create “${name}” tag`)}</Link>
    </div> : null}
  </section>;
}
