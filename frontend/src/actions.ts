import { api, type Server } from "./api";
import { confirm } from "./components/beyond/primitives/dialog";
import { toast } from "./components/beyond/primitives/toast";
import { copyText } from "./components/beyond/utils";
import i18n from "./i18n";

type Messages = { done?: string; failed?: string };

/** Runs it and says how it went. False when it failed. */
export async function attempt(work: () => Promise<unknown>, { done, failed = i18n.t("players.failed") }: Messages = {}) {
  try {
    await work();
    if (done) toast.success(done);
    return true;
  } catch {
    toast.error(failed);
    return false;
  }
}

/** For a row that may leave. Call what it returns once it did: lost focus goes to its pane's title, to the pane beside it when that is gone too, or to the page's title. */
export function holdFocus(from: Element) {
  const title = from.closest(".pane")?.querySelector<HTMLElement>("h2");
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

/** Only asks when someone would be thrown out. */
export const askFirst = ({ name, online }: Server, title: "power.stopTitle" | "power.restartTitle" | "backups.stopTitle", confirmLabel: string) =>
  online.length === 0 ||
  confirm({
    title: i18n.t(title, { name }),
    description: [i18n.t("power.online", { count: online.length }), title === "backups.stopTitle" && i18n.t("backups.stopHint")].filter(Boolean).join(" "),
    confirmLabel,
    cancelLabel: i18n.t("power.cancel"),
    destructive: true,
  });

export const start = ({ id, name }: Server) => attempt(() => api.start(id), { failed: i18n.t("power.startFailed", { name }) });

export async function stop(server: Server) {
  if (await askFirst(server, "power.stopTitle", i18n.t("power.stop"))) await attempt(() => api.stop(server.id), { failed: i18n.t("power.stopFailed", { name: server.name }) });
}

export async function restart(server: Server) {
  if (await askFirst(server, "power.restartTitle", i18n.t("power.restart"))) await attempt(() => api.restart(server.id), { failed: i18n.t("power.startFailed", { name: server.name }) });
}

export const copy = (text: string) => void attempt(() => copyText(text), { done: i18n.t("menu.copied"), failed: i18n.t("menu.copyFailed") });

export const isStopped = ({ state }: Server) => state === "offline" || state === "crashed";

export async function removeServer(from: Element, { id, name }: Server) {
  const sure = await confirm({
    title: i18n.t("servers.removeTitle", { name }),
    description: i18n.t("servers.removeHint"),
    confirmLabel: i18n.t("servers.remove"),
    cancelLabel: i18n.t("power.cancel"),
    destructive: true,
  });
  if (sure) await attemptInRow(from, () => api.removeServer(id), { done: i18n.t("servers.removed", { name }), failed: i18n.t("servers.removeFailed", { name }) });
}
