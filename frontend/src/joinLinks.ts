import { plain } from "../../shared/text.ts";
import type { JoinLink, LinkPlan } from "./api";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** How long an invite link can work, in ms. */
export const LINK_TIMES = [HOUR, DAY, 7 * DAY, 30 * DAY];
export const MAX_USES = 50;
/** Open ones of one server. */
export const MAX_LINKS = 20;
export const MAX_LINK_NAME = 40;
/** What the form starts with. */
export const USUAL_LINK: LinkPlan = { name: "", lasts: 7 * DAY, uses: 1, direct: false };

/** What the page of someone who used a link says first. */
export const ANSWER_TITLES = { waiting: "join.sent", accepted: "join.joined", declined: "join.declined", gone: "join.gone" } as const;

export const isLinkPlan = ({ name, lasts, uses, direct }: LinkPlan) =>
  typeof name === "string" && name === plain(name, MAX_LINK_NAME) && LINK_TIMES.includes(lasts) && Number.isInteger(uses) && uses >= 1 && uses <= MAX_USES && typeof direct === "boolean";
export const isOpenLink = ({ until, uses, used }: Pick<JoinLink, "until" | "uses" | "used">) => used < uses && until > Date.now();
