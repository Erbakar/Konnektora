import { deriveEventSummary, resyncedEventSummary } from "./event-summary";

describe("28/11 #21 etkinlik özeti", () => {
  it("açıklamadan türetilmiş özeti yeni açıklamayla günceller", () => {
    const existing = { title: "Caz", description: "Eski açıklama", summary: deriveEventSummary("Caz", "Eski açıklama") };
    expect(resyncedEventSummary(existing, { description: "Yeni   açıklama" })).toBe("Yeni açıklama");
    expect(resyncedEventSummary({ ...existing, summary: "" }, { description: "Yeni" })).toBe("Yeni");
  });
  it("elle girilmiş özeti korur ve uzun açıklamayı 300 karakterde keser", () => {
    expect(resyncedEventSummary({ title: "Caz", description: "Eski", summary: "Elle yazılmış özet" }, { description: "Yeni" })).toBeUndefined();
    expect(deriveEventSummary("Caz", "a".repeat(400))).toHaveLength(300);
    expect(deriveEventSummary("Caz", "  ")).toBe("Caz");
  });
});
