import { canBeSeen, plain } from "../../shared/text.ts";
import type { JoinLink, LinkPlan } from "./api";
import { isJoinNote } from "./api/joinPage";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** How long an invite link can work, in ms. Null is until someone ends it. */
export const LINK_TIMES: (number | null)[] = [HOUR, DAY, 7 * DAY, 30 * DAY, null];
export const MAX_USES = 50;
/** Open ones of one server. */
export const MAX_LINKS = 20;
export const MAX_LINK_NAME = 40;
/** What the form starts with, but note comes from the server. */
export const USUAL_LINK = { name: "", lasts: 7 * DAY, uses: 1, direct: false, note: "optional" } satisfies LinkPlan;

/** What the page of someone who used a link says first. */
export const ANSWER_TITLES = { waiting: "join.sent", accepted: "join.joined", declined: "join.declined", gone: "join.gone" } as const;

/** What someone typed as a link's name, without what turns the text around it. Empty when nothing of it can be seen. */
export function linkName(typed: string) {
  const name = plain(typed.replace(/[\u202a-\u202e\u2066-\u2069]/g, ""), MAX_LINK_NAME);
  return canBeSeen(name) ? name : "";
}
export const isLinkPlan = ({ name, lasts, uses, direct, note }: LinkPlan) =>
  typeof name === "string" && name === linkName(name) && LINK_TIMES.includes(lasts) && (lasts === null || uses === null ? lasts === uses : Number.isInteger(uses) && uses >= 1 && uses <= MAX_USES) && typeof direct === "boolean" && isJoinNote(note) && (!direct || note === "off");
export const isOpenLink = ({ until, uses, used }: Pick<JoinLink, "until" | "uses" | "used">) => (uses === null || used < uses) && (until === null || until > Date.now());
