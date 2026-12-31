// The whitelist page of a server: a section of its settings, for the pages and the backend.
import { checkPageLook, DEFAULT_PAGE_LOOK, type Media, type PageLook } from "./pageLook.ts";
import { checkTexts, type PageTexts } from "./pageTexts.ts";
import type { JoinNote } from "./server.ts";

/** The texts of the whitelist page and their most characters. */
export const JOIN_TEXTS = { heading: 60, intro: 300, question: 120, button: 30, sent: 300 } as const;
export const JOIN_NOTES: JoinNote[] = ["off", "optional", "required"];
export const isJoinNote = (note: unknown) => JOIN_NOTES.includes(note as JoinNote);
export type JoinText = keyof typeof JOIN_TEXTS;
/** links: the team can make invite links, and those that are open work. Players do not get this one. note: for /whitelist, and what a new invite link starts with. */
export type JoinPage = { links: boolean; look: PageLook; note: JoinNote; texts: PageTexts<JoinText> };

const EMPTY: Record<JoinText, string> = { heading: "", intro: "", question: "", button: "", sent: "" };
export const DEFAULT_JOIN_PAGE: JoinPage = { links: true, look: DEFAULT_PAGE_LOOK, note: "optional", texts: { en: EMPTY, de: EMPTY } };

export function checkJoinPage({ links, look, note, texts }: JoinPage, uploaded: Media[]): JoinPage {
  if (!isJoinNote(note)) throw new Error("The note is off, optional or required");
  if (typeof links !== "boolean") throw new Error("The links are on or off");
  return { links, look: checkPageLook(look, uploaded), note, texts: checkTexts(JOIN_TEXTS, texts) };
}
