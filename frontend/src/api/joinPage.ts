import type { JoinNote } from "../../../shared/server.ts";
import { canBeSeen, plainLines } from "../../../shared/text.ts";
import { checkPageLook, DEFAULT_PAGE_LOOK, type Media, type PageLook } from "./pageLook";
import { checkTexts, type PageTexts } from "./pageTexts";

/** The texts of the whitelist page and their most characters. */
export const JOIN_TEXTS = { heading: 60, intro: 300, question: 120, button: 30, sent: 300 } as const;
/** Of the note a player writes. */
export const MAX_NOTE = 200;
/** The same as what is kept, for the form and the api. Empty when nothing of it can be seen. */
export function tidyNote(typed: string) {
  const note = plainLines(typed, MAX_NOTE);
  return canBeSeen(note) ? note : "";
}
export const JOIN_NOTES: JoinNote[] = ["off", "optional", "required"];
export const isJoinNote = (note: unknown) => JOIN_NOTES.includes(note as JoinNote);
export type JoinText = keyof typeof JOIN_TEXTS;
/** links: the team can make invite links, and those that are open work. Players do not get this one. note: for /whitelist, and what a new invite link starts with. */
export type JoinPage = { links: boolean; look: PageLook; note: JoinNote; texts: PageTexts<JoinText> };

const EMPTY: Record<JoinText, string> = { heading: "", intro: "", question: "", button: "", sent: "" };
export const DEFAULT_JOIN_PAGE: JoinPage = { links: true, look: DEFAULT_PAGE_LOOK, note: "optional", texts: { en: EMPTY, de: EMPTY } };

/** A page saved before the switch for links existed has them on. askNote is how the note was saved before it had three values. */
export const readJoinPage = ({ askNote, ...saved }: Omit<JoinPage, "links" | "note"> & Partial<JoinPage> & { askNote?: boolean }): JoinPage => ({
  ...saved,
  links: saved.links ?? DEFAULT_JOIN_PAGE.links,
  note: saved.note ?? (askNote === false ? "off" : DEFAULT_JOIN_PAGE.note),
});

/** In one go, so a name that holds a placeholder stays as it is. */
export const fillText = (text: string, values: { server: string; name: string }) => text.replace(/\{(server|name)\}/g, (_, key: "server" | "name") => values[key]);

/** The server's own text, or null for Specula's: when there is none, or when it wants a Discord name that nobody knows. */
export function ownText(text: string, server: string, discord: string | null) {
  const own = text.trim();
  return !own || (discord === null && own.includes("{name}")) ? null : fillText(own, { server, name: discord ?? "" });
}

export function checkJoinPage({ links, look, note, texts }: JoinPage, uploaded: Media[]): JoinPage {
  if (!isJoinNote(note)) throw new Error("The note is off, optional or required");
  if (typeof links !== "boolean") throw new Error("The links are on or off");
  return { links, look: checkPageLook(look, uploaded), note, texts: checkTexts(JOIN_TEXTS, texts) };
}
