import { checkPageLook, DEFAULT_PAGE_LOOK, type Media, type PageLook } from "./pageLook";

/** The texts of the whitelist page and their most characters. */
export const JOIN_TEXTS = { heading: 60, intro: 300, question: 120, button: 30, sent: 300 } as const;
export type JoinText = keyof typeof JOIN_TEXTS;
export type Language = "en" | "de";
/** Plain text. An empty one means Specula's own. */
export type JoinTexts = Record<JoinText, string>;
export type JoinPage = { look: PageLook; askNote: boolean; texts: Record<Language, JoinTexts> };

const EMPTY: JoinTexts = { heading: "", intro: "", question: "", button: "", sent: "" };
export const DEFAULT_JOIN_PAGE: JoinPage = { look: DEFAULT_PAGE_LOOK, askNote: true, texts: { en: EMPTY, de: EMPTY } };

/** In one go, so a name that holds a placeholder stays as it is. */
export const fillText = (text: string, values: { server: string; name: string }) => text.replace(/\{(server|name)\}/g, (_, key: "server" | "name") => values[key]);

export function checkJoinPage({ look, askNote, texts }: JoinPage, uploaded: Media[]): JoinPage {
  if (typeof askNote !== "boolean") throw new Error("The note is on or off");
  const clean = (language: Language) => {
    const checked = { ...EMPTY };
    for (const key of Object.keys(JOIN_TEXTS) as JoinText[]) {
      const text: unknown = texts[language][key];
      if (typeof text !== "string" || text.length > JOIN_TEXTS[key]) throw new Error(`The text ${key} is too long`);
      checked[key] = text.trim();
    }
    return checked;
  };
  return { look: checkPageLook(look, uploaded), askNote, texts: { en: clean("en"), de: clean("de") } };
}
