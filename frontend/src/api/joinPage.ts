import { DEFAULT_JOIN_PAGE, type JoinPage } from "../../../shared/joinPage.ts";
import { canBeSeen, plainLines } from "../../../shared/text.ts";

export { checkJoinPage, DEFAULT_JOIN_PAGE, isJoinNote, JOIN_NOTES, JOIN_TEXTS, type Invite, type JoinPage, type JoinText } from "../../../shared/joinPage.ts";

/** Of the note a player writes. */
export const MAX_NOTE = 200;
/** The same as what is kept, for the form and the api. Empty when nothing of it can be seen. */
export function tidyNote(typed: string) {
  const note = plainLines(typed, MAX_NOTE);
  return canBeSeen(note) ? note : "";
}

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
