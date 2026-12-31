// A server's own texts on its public pages, for the pages and the backend.
export type Language = "en" | "de";
/** Plain text. An empty one means Specula's own. */
export type PageTexts<Key extends string> = Record<Language, Record<Key, string>>;

/** `limits` holds the name of each text and its most characters. */
export function checkTexts<Key extends string>(limits: Record<Key, number>, texts: PageTexts<Key>): PageTexts<Key> {
  const clean = (language: Language) =>
    Object.fromEntries(
      (Object.keys(limits) as Key[]).map((key) => {
        const text: unknown = texts[language][key];
        if (typeof text !== "string" || text.length > limits[key]) throw new Error(`The text ${key} is too long`);
        return [key, text.trim()];
      }),
    ) as Record<Key, string>;
  return { en: clean("en"), de: clean("de") };
}
