import { DEFAULT_JOIN_PAGE, type JoinPage } from "../../../shared/joinPage.ts";

export { checkJoinPage, DEFAULT_JOIN_PAGE, isJoinNote, isWaitHours, JOIN_NOTES, JOIN_TEXTS, MAX_NOTE, tidyNote, WAIT_LIMITS, type Invite, type JoinPage, type JoinText } from "../../../shared/joinPage.ts";

/** A page saved before the switch for links existed has them on, one from before the wait gets that of a new one. askNote is how the note was saved before it had three values. */
export const readJoinPage = ({ askNote, ...saved }: Omit<JoinPage, "links" | "waitHours" | "note"> & Partial<JoinPage> & { askNote?: boolean }): JoinPage => ({
  ...saved,
  links: saved.links ?? DEFAULT_JOIN_PAGE.links,
  waitHours: saved.waitHours ?? DEFAULT_JOIN_PAGE.waitHours,
  note: saved.note ?? (askNote === false ? "off" : DEFAULT_JOIN_PAGE.note),
});

/** In one go, so a name that holds a placeholder stays as it is. */
export const fillText = (text: string, values: { server: string; name: string }) => text.replace(/\{(server|name)\}/g, (_, key: "server" | "name") => values[key]);

/** The server's own text, or null for Specula's: when there is none, or when it wants a Discord name that nobody knows. */
export function ownText(text: string, server: string, discord: string | null) {
  const own = text.trim();
  return !own || (discord === null && own.includes("{name}")) ? null : fillText(own, { server, name: discord ?? "" });
}
