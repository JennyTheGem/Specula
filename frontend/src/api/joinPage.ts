import { checkPageLook, DEFAULT_PAGE_LOOK, type Media, type PageLook } from "./pageLook";
import { checkTexts, type PageTexts } from "./pageTexts";

/** The texts of the whitelist page and their most characters. */
export const JOIN_TEXTS = { heading: 60, intro: 300, question: 120, button: 30, sent: 300 } as const;
/** Of the note a player writes. */
export const MAX_NOTE = 200;
export type JoinText = keyof typeof JOIN_TEXTS;
/** links: the team can make invite links, and those that are open work. Players do not get this one. */
export type JoinPage = { links: boolean; look: PageLook; askNote: boolean; texts: PageTexts<JoinText> };

const EMPTY: Record<JoinText, string> = { heading: "", intro: "", question: "", button: "", sent: "" };
export const DEFAULT_JOIN_PAGE: JoinPage = { links: true, look: DEFAULT_PAGE_LOOK, askNote: true, texts: { en: EMPTY, de: EMPTY } };

/** A page saved before the switch for links existed has them on. */
export const readJoinPage = (saved: Omit<JoinPage, "links"> & Partial<JoinPage>): JoinPage => ({ ...saved, links: saved.links ?? DEFAULT_JOIN_PAGE.links });

/** In one go, so a name that holds a placeholder stays as it is. */
export const fillText = (text: string, values: { server: string; name: string }) => text.replace(/\{(server|name)\}/g, (_, key: "server" | "name") => values[key]);

/** The server's own text, or null for Specula's: when there is none, or when it wants a Discord name that nobody knows. */
export function ownText(text: string, server: string, discord: string | null) {
  const own = text.trim();
  return !own || (discord === null && own.includes("{name}")) ? null : fillText(own, { server, name: discord ?? "" });
}

export function checkJoinPage({ links, look, askNote, texts }: JoinPage, uploaded: Media[]): JoinPage {
  if (typeof askNote !== "boolean") throw new Error("The note is on or off");
  if (typeof links !== "boolean") throw new Error("The links are on or off");
  return { links, look: checkPageLook(look, uploaded), askNote, texts: checkTexts(JOIN_TEXTS, texts) };
}
