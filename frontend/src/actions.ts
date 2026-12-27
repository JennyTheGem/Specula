import { api, ConfirmError, type Server } from "./api";
import { toast } from "./components/beyond/primitives/toast";
import { copyText } from "./components/beyond/utils";
import i18n from "./i18n";
import { accountId } from "./store";
import { askPassword, askSure, type Question } from "./sure";
import { askWhen } from "./when";

/** The question goes above the password, when the backend wants it. */
type Messages = { done?: string; failed?: string; question?: Question };

/** Runs it and says how it went. False when it failed. A dangerous action asks for the password first if it has to, a cancel is silent. */
export async function attempt(work: () => Promise<unknown>, messages: Messages = {}): Promise<boolean> {
  const { done, failed = i18n.t("players.failed"), question = { title: i18n.t("confirm.title") } } = messages;
  const from = accountId();
  try {
    await work();
    if (done) toast.success(done);
    return true;
  } catch (error) {
    // Someone else signed in meanwhile: not their question.
    if (error instanceof ConfirmError) return accountId() === from && (await askPassword(question)) && attempt(work, messages);
    toast.error(failed);
    return false;
  }
}

/** For a row that may leave. Call what it returns once it did: lost focus goes to the title of its pane or list, to the pane beside it when that is gone too, or to the page's title. */
export function holdFocus(from: Element) {
  const title = from.closest(".pane, .sessions")?.querySelector<HTMLElement>("h2");
  const column = from.closest(".column");
  return () => {
    if (document.activeElement === document.body) (title?.isConnected ? title : (column ?? document).querySelector<HTMLElement>(column ? "h2" : "h1"))?.focus();
  };
}

export async function attemptInRow(from: Element, work: () => Promise<unknown>, messages?: Messages) {
  const refocus = holdFocus(from);
  const worked = await attempt(work, messages);
  requestAnimationFrame(refocus);
  return worked;
}

export const start = ({ id, name }: Server) => attempt(() => api.start(id), { failed: i18n.t("power.startFailed", { name }) });

/** These two can ask first. */
export const stop = (server: Server) => askWhen(server, "stop", () => attempt(() => api.stop(server.id), { failed: i18n.t("power.stopFailed", { name: server.name }) }));

export const restart = (server: Server) => askWhen(server, "restart", () => attempt(() => api.restart(server.id), { failed: i18n.t("power.startFailed", { name: server.name }) }));

export const copy = (text: string) => void attempt(() => copyText(text), { done: i18n.t("menu.copied"), failed: i18n.t("menu.copyFailed") });

export const isStopped = ({ state }: Server) => state === "offline" || state === "crashed";

export async function removeServer(from: Element, { id, name }: Server) {
  const question = {
    title: i18n.t("servers.removeTitle", { name }),
    description: i18n.t("servers.removeHint"),
    confirmLabel: i18n.t("servers.remove"),
    destructive: true,
  };
  return (await askSure(question)) && attemptInRow(from, () => api.removeServer(id), { done: i18n.t("servers.removed", { name }), failed: i18n.t("servers.removeFailed", { name }), question });
}
