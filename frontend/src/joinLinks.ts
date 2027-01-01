import type { LinkPlan } from "../../shared/joinLinks.ts";

export * from "../../shared/joinLinks.ts";

/** What the form starts with, but note comes from the server. */
export const USUAL_LINK = { name: "", lasts: 7 * 24 * 60 * 60_000, uses: 1, direct: false, note: "optional" } satisfies LinkPlan;

/** What the page of someone who used a link says first. */
export const ANSWER_TITLES = { waiting: "join.sent", accepted: "join.joined", declined: "join.declined", gone: "join.gone" } as const;
