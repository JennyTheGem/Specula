import { api, ApiError, ConfirmError, NotBuiltError, TooOldError, type Server } from "./api";
import { toast } from "./components/beyond/primitives/toast";
import { getToasts } from "./components/beyond/primitives/toast/toastQueue";
import { copyText } from "./components/beyond/utils";
import i18n from "./i18n";
import { isUnsure, serverProblem } from "./problem";
import { accountId, isHeldBack, layOver, takeOff, useStore } from "./store";
import { askPassword, askSure, type Question } from "./sure";
import type { Apply } from "./waiting";
import { askWhen } from "./when";

/** The question goes above the password, when the backend wants it, a function makes it only then. undo and again get a button in the message that it worked or did not. about: a newer message about the same thing takes the place of the old one. failed can look at the error, and one that gives none says it itself. hopeless: again would fail the same way, so no button. */
type Messages = { about?: string; done?: string | (() => string | undefined); failed?: string | ((error: unknown) => string | null | undefined); question?: Question | (() => Question); undo?: () => unknown; again?: () => unknown; hopeless?: (error: unknown) => boolean };

/** Runs it and says how it went. False when it failed. A dangerous action asks for the password first if it has to, a cancel is silent. */
export async function attempt(work: () => Promise<unknown>, messages: Messages = {}): Promise<boolean> {
  const { done, failed = i18n.t("players.failed"), question = { title: i18n.t("confirm.title") }, undo, again, hopeless, about } = messages;
  const from = accountId();
  // Signed out meanwhile, or someone else signed in: not their question and not their news.
  const same = () => accountId() === from;
  const button = (actionLabel: string, action?: () => unknown) => ({ key: about, ...(action && { actionLabel, action: () => void (same() && action()) }) });
  const before = about !== undefined && getToasts().find(({ key }) => key === about);
  if (before) toast.dismiss(before.id);
  try {
    await work();
    const text = typeof done === "function" ? done() : done;
    if (text && same()) toast.success(text, button(i18n.t("players.undo"), undo));
    return true;
  } catch (error) {
    if (!same() || isHeldBack(error)) return false;
    if (error instanceof ConfirmError) return (await askPassword(typeof question === "function" ? question() : question)) && attempt(work, messages);
    if (error instanceof NotBuiltError) toast.error(i18n.t("load.notBuilt"), { key: about });
    else {
      const text = typeof failed === "function" ? failed(error) : failed;
      if (text) toast.error(text, button(i18n.t("load.again"), hopeless?.(error) ? undefined : again));
    }
    return false;
  }
}

/** One call after the other for the same thing, so the backend gets them in the order of the clicks. */
export function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const { turns } = useStore.getState();
  const before = turns.get(key);
  const from = accountId();
  // Signed out while it waited: the next person must not send it.
  const next = () => (accountId() === from ? work() : Promise.reject(new Error("Signed out")));
  const turn = before ? before.then(next, next) : work();
  turns.set(key, turn);
  const over = () => void (turns.get(key) === turn && turns.delete(key));
  turn.then(over, over);
  return turn;
}

export const playerKey = (name: string) => `player:${name.toLowerCase()}`;

type Instant = {
  /** What it is about: playerKey for everything with a player. */
  key: string;
  apply: Apply;
  send: () => Promise<unknown>;
  done?: string | (() => string);
  failed: string | ((error: unknown) => string);
  /** For something only one person can do, such as answering a request: what it says when it is over already. */
  gone?: string;
  /** For the same: without an answer, whether the live data shows that it worked. */
  isDone?: (now: Server) => boolean;
  /** What is sure then, until the live data tells the rest. */
  left?: Apply;
  undo?: () => unknown;
  hopeless?: (error: unknown) => boolean;
  /** For its messages, when it is not the key. */
  about?: string;
};

/** Refused for sure: when the live data looks as if it worked, that has another reason. */
const REFUSED = ["notTaken", "banned"];

/** How long the backend may take to tell about what it has answered already. */
const TOLD = 5000;
/** A wait shorter than this is not worth a loading look. loading.css has it too. */
export const LATE = 150;
let nextChange = 0;

/** For something small that can be taken back: the page shows it at once, the message comes with the answer. When it fails it is taken off again and the message has a button to try again, unless it is hopeless. from: the button or row that may leave. */
export async function instant(serverId: string, change: Instant, from?: Element | null): Promise<boolean> {
  const { key, apply, send, done, failed, gone, isDone, left, undo, hopeless, about = key } = change;
  const id = ++nextChange;
  const account = accountId();
  const refocus = from && holdFocus(from);
  layOver({ id, serverId, key, at: Date.now(), apply });
  if (refocus) requestAnimationFrame(refocus);
  let faster = false;
  const work = async () => {
    try {
      await inTurn(`${serverId}/${key}`, send);
    } catch (error) {
      const server = useStore.getState().real.find((one) => one.id === serverId);
      const code = error instanceof ApiError ? error.code : "";
      const isGone = gone !== undefined && code === "gone";
      if (!isGone && (error instanceof ConfirmError || REFUSED.includes(code) || !server || apply(server) !== null)) throw error;
      if (isGone && left && accountId() === account) {
        takeOff(id);
        layOver({ id, serverId, key, at: Date.now(), apply: left });
      }
      // It is so anyway: only the answer got lost, or someone else did it.
      faster = gone !== undefined && !(server && isUnsure(error) && isDone?.(server));
      if (faster && accountId() === account) toast.info(gone!, { key: `${serverId}/${about}` });
    }
  };
  const worked = await attempt(work, { done: () => (faster ? undefined : typeof done === "function" ? done() : done), failed, undo, hopeless, about: `${serverId}/${about}`, again: () => instant(serverId, change) });
  // Without live data nothing tells about it, so it stays until there is some again.
  const told = () => (useStore.getState().lost ? void setTimeout(told, TOLD) : takeOff(id));
  if (worked) setTimeout(told, TOLD);
  else takeOff(id);
  return worked && !faster;
}

/** For what the backend has to do first, or what is dangerous: useRunning(key) says that it runs, and a second press does nothing. act tells the buttons of one thing apart. from: the button or row that may leave. */
export async function run(key: string, act: string, work: () => Promise<unknown>, messages?: Messages, from?: Element | null): Promise<boolean> {
  const { running } = useStore.getState();
  if (Object.hasOwn(running, key)) return false;
  let mine = { act, late: false };
  const show = () => useStore.setState((s) => ({ running: { ...s.running, [key]: mine } }));
  const isMine = () => useStore.getState().running[key] === mine;
  const about = { about: key, ...messages };
  show();
  const timer = setTimeout(() => {
    if (!isMine()) return;
    mine = { act, late: true };
    show();
  }, LATE);
  try {
    return await (from ? attemptInRow(from, () => inTurn(key, work), about) : attempt(() => inTurn(key, work), about));
  } finally {
    clearTimeout(timer);
    if (isMine()) useStore.setState((s) => ({ running: Object.fromEntries(Object.entries(s.running).filter(([other]) => other !== key)) }));
  }
}

/** For a row that may leave. Call what it returns once it did: lost focus goes to the title of its pane, list or `data-hold`, to the pane beside it when that is gone too, or to the page's title. From the nav it goes to the first link there. */
export function holdFocus(from: Element) {
  const title = from.closest(".pane, .sessions, [data-hold]")?.querySelector<HTMLElement>("h2");
  const column = from.closest(".column");
  const nav = from.closest(".beySidebar");
  return () => {
    if (document.activeElement !== document.body) return;
    if (nav?.isConnected) nav.querySelector("a")?.focus();
    else (title?.isConnected ? title : (column ?? document).querySelector<HTMLElement>(column ? "h2" : "h1"))?.focus();
  };
}

export async function attemptInRow(from: Element, work: () => Promise<unknown>, messages?: Messages) {
  const refocus = holdFocus(from);
  // The live data can take the row away long before the answer. Only once: after that the focus is where the person wants it.
  let moved = false;
  const stop = useStore.subscribe(() => void requestAnimationFrame(() => {
    if (moved || from.isConnected || document.activeElement !== document.body) return;
    moved = true;
    stop();
    refocus();
  }));
  try {
    return await attempt(work, messages);
  } finally {
    stop();
    requestAnimationFrame(() => moved || refocus());
  }
}

export const powerKey = ({ id }: Server) => `${id}/power`;

/** Its start still waits under powerKey then. */
export const earlyStopKey = ({ id }: Server) => `${id}/stop`;

const notDone = (key: "startFailed" | "stopFailed" | "restartFailed", { name }: Server) => (error: unknown) =>
  i18n.t(error instanceof TooOldError ? "power.tooOld" : error instanceof ApiError && error.code === "busy" ? "servers.removeBusy" : `power.${key}`, { name });

export const start = (server: Server) => run(powerKey(server), "start", () => api.start(server.id), { failed: notDone("startFailed", server) });

/** A crashed server is off already: a stop only ends its wait for the next try. */
const notKeptOff = ({ name }: Server) => (error: unknown) =>
  error instanceof ApiError && error.code === "busy" ? i18n.t("servers.removeBusy", { name }) : serverProblem(error, name, i18n.t("power.keepOffFailed", { name }));

/** These two can ask first. */
export const stop = (server: Server) => askWhen(server, "stop", () => run(server.state === "starting" ? earlyStopKey(server) : powerKey(server), "stop", () => api.stop(server.id), { failed: server.state === "crashed" ? notKeptOff(server) : notDone("stopFailed", server) }));

export const restart = (server: Server) => askWhen(server, "restart", () => run(powerKey(server), "restart", () => api.restart(server.id), { failed: notDone("restartFailed", server) }));

export const copy = (text: string) => void attempt(() => copyText(text), { done: i18n.t("menu.copied"), failed: i18n.t("menu.copyFailed") });

export const isStopped = ({ state }: Pick<Server, "state">) => state === "offline" || state === "crashed";

/** Its files are being copied: no start, no removal and no other copy. */
export const isHeld = ({ backingUp, restoring }: Server) => backingUp || restoring !== null;

export const removeKey = ({ id }: Pick<Server, "id">) => `${id}/remove`;

/** Why it stays, for what the page could not know before. */
const NOT_REMOVED = new Map<unknown, "removeRunning" | "removeBusy" | "removeNoDocker" | "notFound">([
  ["running", "removeRunning"],
  ["busy", "removeBusy"],
  ["noDocker", "removeNoDocker"],
  ["unknown", "notFound"],
]);
const notRemoved = (name: string) => (error: unknown) => i18n.t(`servers.${NOT_REMOVED.get(error instanceof ApiError && error.code) ?? "removeFailed"}`, { name });

export async function removeServer(from: Element, { id, name }: Server) {
  const question = {
    title: i18n.t("servers.removeTitle", { name }),
    description: i18n.t("servers.removeHint"),
    confirmLabel: i18n.t("servers.remove"),
    destructive: true,
  };
  return (await askSure(question)) && run(removeKey({ id }), "remove", () => api.removeServer(id), { done: i18n.t("servers.removed", { name }), failed: notRemoved(name), question }, from);
}
