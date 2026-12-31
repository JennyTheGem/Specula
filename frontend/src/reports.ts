import { plainLines } from "../../shared/text.ts";
import type { Report, Server } from "./api";
import { samePlayer } from "./playerName";

/** Open ones of one server that came from Discord. */
export const MAX_REPORTS = 100;
/** The same from the report page, counted apart: neither way can fill up the other. */
export const MAX_PAGE_REPORTS = 50;
/** From one address on the report page, over all servers. */
export const PAGE_REPORTS_AN_HOUR = 3;
/** Characters of what happened. */
export const MAX_REPORT = 500;

/** More lines than this would push the rest of the page away. */
const MAX_LINES = 20;
/** Plain text with at most one empty line in a row. What is over MAX_LINES goes on in the last one. */
export function tidyReport(text: string) {
  const lines = plainLines(text, MAX_REPORT).replace(/\n\s*\n/g, "\n\n").split("\n");
  const rest = lines.splice(MAX_LINES - 1).filter((line) => line.trim());
  return [...lines, ...(rest.length ? [rest.join(" ")] : [])].join("\n");
}

/** With something to see in it, and as tidyReport leaves it. */
export const isReportText = (text: unknown) => typeof text === "string" && /[^\p{C}\p{Z}\p{DI}\u2800]/u.test(text) && text === tidyReport(text);

export const countFrom = (reports: Report[] | null, from: Report["from"]) => (reports ?? []).filter((report) => report.from === from).length;

/** Written on the report page under this Minecraft name. What a Discord person wrote never counts here, and a typed name is never one of Discord. */
export const typedBy = ({ from, by }: Report, name: string) => from === "page" && samePlayer(by, name);

/** The players of whoever wrote it. Nobody for the report page: a name typed there proves nothing, also when a player has it. */
export const writersOf = ({ from, by }: Report, discordNames: Server["discordNames"]) => (from === "page" ? [] : discordNames.filter((known) => known.discord === by).map((known) => known.player));

/** What waits for someone on a server's players page. */
export const waitingIn = ({ requests, reports }: Pick<Server, "requests" | "reports">) => ({ requests: requests.length, reports: reports?.length ?? 0 });
