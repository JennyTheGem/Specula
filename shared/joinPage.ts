// The whitelist page of a server: a section of its settings, for the pages and the backend.
import { checkPageLook, DEFAULT_PAGE_LOOK, type Media, type PageLook } from "./pageLook.ts";
import { checkTexts, type Language, type PageTexts } from "./pageTexts.ts";
import type { JoinNote } from "./server.ts";
import { canBeSeen, plainLines } from "./text.ts";

/** The texts of the whitelist page and their most characters. */
export const JOIN_TEXTS = { heading: 60, intro: 300, question: 120, button: 30, sent: 300 } as const;
export const JOIN_NOTES: JoinNote[] = ["off", "optional", "required"];
export const isJoinNote = (note: unknown) => JOIN_NOTES.includes(note as JoinNote);
export type JoinText = keyof typeof JOIN_TEXTS;
/** links: the team can make invite links, and those that are open work. note: for /whitelist, and what a new invite link starts with. waitHours: so many whole hours someone from Discord waits after a decline, 0 for none. Players get neither links nor waitHours. */
export type JoinPage = { links: boolean; waitHours: number; look: PageLook; note: JoinNote; texts: PageTexts<JoinText> };

/** The longest wait after a decline. */
export const MAX_WAIT_HOURS = 168;
export const WAIT_LIMITS = { min: 0, max: MAX_WAIT_HOURS };
export const isWaitHours = (hours: unknown) => Number.isInteger(hours) && Number(hours) >= 0 && Number(hours) <= MAX_WAIT_HOURS;

/** Of the note a player writes. */
export const MAX_NOTE = 200;
/** The same as what is kept, for the form and the api. Empty when nothing of it can be seen. */
export function tidyNote(typed: string) {
  const note = plainLines(typed, MAX_NOTE);
  return canBeSeen(note) ? note : "";
}

/** What a sign-up link from Discord or an invite link of the team leads to. discord is null for one of the team, only that can be direct. An unknown link counts as expired, as one that was ended. expiresIn is in ms, so a wrong clock on the player's side does not matter, and null for every link of the team: nothing tells a player which one has no end. The background comes without its file name, note is the link's own for one of the team, for one from Discord what the server has right now. player is the name typed after /whitelist: unchecked but for its shape, it only fills the field. */
export type Invite = { status: "open"; server: string; accent: string | null; icon: string | null; discord: string | null; player: string | null; direct: boolean; expiresIn: number | null; page: Omit<JoinPage, "links" | "waitHours"> } | { status: "expired" | "used" };

/** What became of someone who used an invite link. sent is the server's own text for after sending. The address comes only once they are in. */
export type JoinAnswer = { server: string; accent: string | null; icon: string | null; look: PageLook; player: string } & ({ status: "waiting"; sent: Record<Language, string> } | { status: "declined" } | { status: "accepted"; address: string; maintenance: boolean });

const EMPTY: Record<JoinText, string> = { heading: "", intro: "", question: "", button: "", sent: "" };
export const DEFAULT_JOIN_PAGE: JoinPage = { links: true, waitHours: 1, look: DEFAULT_PAGE_LOOK, note: "optional", texts: { en: EMPTY, de: EMPTY } };

export function checkJoinPage({ links, waitHours, look, note, texts }: JoinPage, uploaded: Media[]): JoinPage {
  if (!isJoinNote(note)) throw new Error("The note is off, optional or required");
  if (typeof links !== "boolean") throw new Error("The links are on or off");
  if (!isWaitHours(waitHours)) throw new Error("The wait is 0 to 168 whole hours");
  return { links, waitHours, look: checkPageLook(look, uploaded), note, texts: checkTexts(JOIN_TEXTS, texts) };
}
