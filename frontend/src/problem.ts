import { ApiError, NotBuiltError } from "./api";
import i18n from "./i18n";

/** The right or the server is gone, so trying again cannot help. */
export const isHopeless = (error: unknown) => error instanceof ApiError && ["forbidden", "unknown"].includes(error.code);

/** What a failed call says to people. otherwise: for a failure with no reason they could use. */
export function problemText(error: unknown, otherwise = i18n.t(error instanceof ApiError ? "players.failed" : "login.failed")) {
  if (error instanceof NotBuiltError) return i18n.t("load.notBuilt");
  if (!(error instanceof ApiError)) return otherwise;
  if (["busy", "wait"].includes(error.code)) return i18n.t("login.busy");
  return isLost(error) ? i18n.t("login.failed") : otherwise;
}

/** The same for a call about one server. */
export const serverProblem = (error: unknown, name: string, otherwise: string) => (isHopeless(error) ? i18n.t((error as ApiError).code === "forbidden" ? "players.problem.noRight" : "players.problem.noServer", { name }) : problemText(error, otherwise));

/** The same for the token of the Discord bot. The main owner can have handed over a moment ago. */
export const tokenProblem = (error: unknown, otherwise: string) => (error instanceof ApiError && error.code === "forbidden" ? i18n.t("discord.onlyMainOwner") : problemText(error, otherwise));

/** No answer came, so nobody knows whether it worked. */
export const isLost = (error: unknown) => error instanceof ApiError && ["unreachable", "late", "broken"].includes(error.code);

/** The same, or the server gave Specula no answer. */
export const isUnsure = (error: unknown) => isLost(error) || (error instanceof ApiError && ["noAnswer", "mayHaveRun"].includes(error.code));

/** The answer got lost, or what it was about is gone already: look whether it worked. Every other failure is a refusal. */
export const mayHaveWorked = (error: unknown) => isLost(error) || (error instanceof ApiError && ["failed", "unknown"].includes(error.code));

const MAINTENANCE = new Map<unknown, "players.problem.wait" | "players.problem.noLine" | "players.problem.notTaken" | "players.problem.noRight" | "players.problem.noServer" | "servers.removeBusy" | "account.mojangDown">([
  ["wait", "players.problem.wait"],
  ["noLine", "players.problem.noLine"],
  ["notTaken", "players.problem.notTaken"],
  ["forbidden", "players.problem.noRight"],
  ["unknown", "players.problem.noServer"],
  ["busy", "servers.removeBusy"],
  ["mojangDown", "account.mojangDown"],
]);
/** For turning maintenance on or off and changing it. text: what did not happen, without a full stop. name: the server's. */
export const maintenanceProblem = (text: string, name: string) => (error: unknown) => {
  if (isUnsure(error)) return i18n.t("players.problem.lost", { name });
  if (!(error instanceof ApiError)) return text;
  const why = error.code === "noSuchPlayer" && error.player ? i18n.t("account.playerUnknown", { name: error.player }) : MAINTENANCE.has(error.code) && i18n.t(MAINTENANCE.get(error.code)!, { name });
  return why ? `${text}. ${why}` : text;
};

/** The text for a new password that the backend refused, undefined when it was about something else. */
export const passwordProblem = (error: unknown) => (!(error instanceof ApiError) ? undefined : error.code === "tooCommon" ? i18n.t("setup.passwordCommon") : error.code === "invalid" ? i18n.t("setup.passwordError") : undefined);

/** How many ms the next try has to wait, 0 when the error is about something else. */
export const waitOf = (error: unknown) => (error instanceof ApiError && error.code === "wait" ? Math.max(1000, error.waitFor) : 0);
