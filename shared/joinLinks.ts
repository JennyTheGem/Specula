// The invite links the team makes, for the pages and the backend.
import { isJoinNote } from "./joinPage.ts";
import type { JoinLink } from "./server.ts";
import { canBeSeen, plain } from "./text.ts";

/** lasts is one of LINK_TIMES. uses is null for any number of players, always so when lasts is null. isLinkPlan has the rules. */
export type LinkPlan = Pick<JoinLink, "name" | "uses" | "direct" | "note"> & { lasts: number | null };
/** What making one gives back. The address is never told again. */
export type MadeInvite = { id: string; address: string };

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** How long an invite link can work, in ms. Null is until someone ends it. */
export const LINK_TIMES: (number | null)[] = [HOUR, DAY, 7 * DAY, 30 * DAY, null];
export const MAX_USES = 50;
/** Open ones of one server. */
export const MAX_LINKS = 20;
export const MAX_LINK_NAME = 40;

/** What someone typed as a link's name. Empty when nothing of it can be seen. */
export function linkName(typed: string) {
  const name = plain(typed, MAX_LINK_NAME);
  return canBeSeen(name) ? name : "";
}
export const isLinkPlan = ({ name, lasts, uses, direct, note }: LinkPlan) =>
  typeof name === "string" && name === linkName(name) && LINK_TIMES.includes(lasts) && (uses === null || (lasts !== null && Number.isInteger(uses) && uses >= 1 && uses <= MAX_USES)) && typeof direct === "boolean" && isJoinNote(note) && (!direct || note === "off");
export const isOpenLink = ({ until, uses, used }: Pick<JoinLink, "until" | "uses" | "used">, now = Date.now()) => (uses === null || used < uses) && (until === null || until > now);
