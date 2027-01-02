import { create } from "zustand";

import { can, type Right } from "./access";
import { api, MustChangePasswordError, onMustChangePassword, onSignedOut, type CodeNeeded, type CopyProblem, type DiskSpace, type LogLine, type Server, type ServerEvent, type Session, type Typed } from "./api";
import { lay, type Change } from "./waiting";

/** late: it takes long enough to show it where nothing was pressed. */
export type Running = { act: string; late: boolean };

type State = {
  session: Session | null;
  /** What the pages show: `real` with the waiting changes laid over it. */
  servers: Server[];
  /** What the backend told, and what it has not told about yet. */
  real: Server[];
  waiting: Change[];
  /** What runs, by what it is about, such as "survival/power". */
  running: Record<string, Running>;
  /** The last call for each thing, the next one waits for it. */
  turns: Map<string, Promise<unknown>>;
  /** False until every server has arrived. */
  loaded: boolean;
  /** No live data comes. It ends by itself once some does. */
  lost: boolean;
  /** Goes up to connect again, and whether that is under way. */
  connects: number;
  connecting: boolean;
  logs: Record<string, LogLine[]>;
  /** Goes up when settings changed somewhere, so an open form loads them again. */
  settingsChanged: number;
  /** The same for where the account is signed in. */
  sessionsChanged: number;
  /** The same for the activity log. */
  activityChanged: number;
  /** The same for the switches for calls to others. */
  callsChanged: number;
  /** Whether players get the face of their skin. Without a session nobody tells. */
  skins: boolean;
  /** The same for the Discord bot. */
  discordChanged: number;
  /** The same for who the main owner is. */
  ownerChanged: number;
  /** The same for the accounts. */
  accountsChanged: number;
  /** Why Specula could not copy its own database, null when it could. Only overall admins hear it. */
  ownCopy: CopyProblem | null;
  /** How full the disk is, null while nobody told. Only overall admins hear it. */
  disk: DiskSpace | null;
  /** The last session was ended from elsewhere. The sign in page says so. */
  ended: boolean;
  /** The password of this account was right, and its code is next. until is on performance.now(). */
  codeStep: { name: string; until: number } | null;
  /** On performance.now(): until then dangerous actions work without the password. */
  confirmedUntil: number;
};

const EMPTY = { servers: [], real: [], waiting: [], loaded: false, logs: {}, ownCopy: null, disk: null };

export const useStore = create<State>(() => ({ session: null, ...EMPTY, running: {}, turns: new Map(), lost: false, connects: 0, connecting: false, settingsChanged: 0, sessionsChanged: 0, activityChanged: 0, callsChanged: 0, skins: true, discordChanged: 0, ownerChanged: 0, accountsChanged: 0, ended: false, codeStep: null, confirmedUntil: 0 }));

const NONE: LogLine[] = [];
export const useServer = (id: string | undefined) => useStore((s) => s.servers.find((server) => server.id === id));
/** Without what still waits: for what has to be loaded again once the backend really changed. */
export const useRealServer = (id: string | undefined) => useStore((s) => s.real.find((server) => server.id === id));
/** The newest change of this key that still waits. */
export const useWaiting = (serverId: string, key: string) => useStore((s) => s.waiting.findLast((change) => change.serverId === serverId && change.key === key));

/** What runs right now, for the button that was pressed or its row. */
export function useRunning() {
  const running = useStore((s) => s.running);
  return (key: string): Running | undefined => (Object.hasOwn(running, key) ? running[key] : undefined);
}

// A server can be called "constructor".
const logOf = (logs: State["logs"], id: string) => (Object.hasOwn(logs, id) ? logs[id] : NONE);
export const useLog = (id: string) => useStore((s) => logOf(s.logs, id));

const accountOf = ({ session }: Pick<State, "session">) => (session?.status === "signedIn" ? session.account : null);
export const useAccount = () => useStore(accountOf);
export const accountNow = () => accountOf(useStore.getState());
export const accountId = () => accountNow()?.id;
/** What the signed-in account may do on a server, or without one on the whole install. */
export function useCan(serverId?: string) {
  const account = useAccount();
  return (right: Right) => can(account, serverId, right);
}

// Trimmed in big steps, so a long log rarely shifts under someone reading it.
const KEEP = 2000;
const trim = (lines: LogLine[]) => (lines.length > KEEP * 1.5 ? lines.slice(-KEEP) : lines);

export function applyEvent(event: ServerEvent) {
  if (event.type === "ended") return sessionEnded();
  useStore.setState((s) => {
    if (event.type === "log") return { logs: { ...s.logs, [event.serverId]: trim([...logOf(s.logs, event.serverId), ...event.lines]) } };
    if (event.type === "settings") return { settingsChanged: s.settingsChanged + 1 };
    if (event.type === "sessions") return { sessionsChanged: s.sessionsChanged + 1 };
    if (event.type === "activity") return { activityChanged: s.activityChanged + 1 };
    if (event.type === "calls") return { callsChanged: s.callsChanged + 1 };
    if (event.type === "skins") return { skins: event.on };
    if (event.type === "discord") return { discordChanged: s.discordChanged + 1 };
    if (event.type === "owner") return { ownerChanged: s.ownerChanged + 1, session: withOwner(s.session, event.id) };
    if (event.type === "ownCopy") return { ownCopy: event.problem };
    if (event.type === "disk") return { disk: event.disk };
    if (event.type === "accounts") return { accountsChanged: s.accountsChanged + 1 };
    if (event.type === "password") return { session: s.session?.status === "signedIn" ? { ...s.session, account: { ...s.session.account, ownPassword: event.own } } : s.session };
    if (event.type === "minecraftName") return { session: withMinecraftName(s.session, event.name) };
    if (event.type === "ready") return { loaded: true, lost: false, connecting: false };
    if (event.type === "lost") return { lost: true, connecting: false };
    if (event.type === "removed") {
      const { [event.serverId]: _gone, ...logs } = s.logs;
      return { ...shown(s.real.filter((old) => old.id !== event.serverId), s.waiting), logs };
    }
    if (event.type === "usage") return shown(s.real.map((old) => (old.id === event.serverId ? { ...old, memory: { ...old.memory, used: event.memory }, cpu: event.cpu } : old)), s.waiting);
    const { server } = event;
    return shown(s.real.some((old) => old.id === server.id) ? s.real.map((old) => (old.id === server.id ? server : old)) : [...s.real, server], s.waiting);
  });
}

const shown = (real: Server[], waiting: Change[]) => ({ real, ...lay(real, waiting) });
export const layOver = (change: Change) => useStore.setState((s) => shown(s.real, [...s.waiting, change]));
export const takeOff = (id: number) => useStore.setState((s) => (s.waiting.some((change) => change.id === id) ? shown(s.real, s.waiting.filter((change) => change.id !== id)) : s));

/** So long after nobody looks at the tab any more its live data stops. */
const HIDDEN = 10_000;

/** Live data while signed in. A hidden tab lets go of it, and takes it up again without a word when someone looks at it: without HTTP/2 a browser has six connections for all tabs together, and the next tab would hang. */
export function connect() {
  let stop: (() => void) | null = feed();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    clearTimeout(timer);
    if (!document.hidden) return void (stop ??= feed());
    timer = setTimeout(() => {
      stop?.();
      stop = null;
    }, HIDDEN);
  };
  look();
  document.addEventListener("visibilitychange", look);
  return () => {
    document.removeEventListener("visibilitychange", look);
    clearTimeout(timer);
    stop?.();
  };
}

/** Whose data is there. */
let fedFor: string | undefined;

/** Starts clean, so a reconnect never doubles the log. What the same account had stays until the new data is complete: an open form keeps what was typed. */
function feed() {
  const account = accountId();
  if (fedFor !== account) {
    fedFor = account;
    useStore.setState(EMPTY);
    return listen();
  }
  // The live data does not say whose it is, and someone else can have signed in in this browser meanwhile.
  let stop: (() => void) | undefined;
  let over = false;
  askWho().then(
    () => {
      if (!over && accountId() === account) stop = listen();
    },
    () => {
      if (!over) applyEvent({ type: "lost" });
    },
  );
  return () => {
    over = true;
    stop?.();
  };
}

function listen() {
  let early: ServerEvent[] | null = useStore.getState().loaded ? [] : null;
  if (!early) useStore.setState(EMPTY);
  return api.connect((event) => {
    // With someone else's password nothing more comes, ready neither.
    if (!early || event.type === "lost" || event.type === "ended" || (event.type === "password" && !event.own)) return applyEvent(event);
    early.push(event);
    if (event.type !== "ready") return;
    const all = early;
    early = null;
    const { waiting } = useStore.getState();
    // What changed meanwhile was not told.
    useStore.setState((s) => ({ ...EMPTY, loaded: true, settingsChanged: s.settingsChanged + 1, sessionsChanged: s.sessionsChanged + 1, activityChanged: s.activityChanged + 1, callsChanged: s.callsChanged + 1, discordChanged: s.discordChanged + 1 }));
    all.forEach(applyEvent);
    // Once every server is back, or theirs would count as gone.
    waiting.forEach(layOver);
  });
}

const withOwner = (session: Session | null, id: string): Session | null => {
  if (session?.status !== "signedIn") return session;
  const { owner, coOwner, ...account } = session.account;
  if (account.id === id) return { ...session, account: { ...account, admin: true, owner: true } };
  // Whoever hands over stays an owner.
  return { ...session, account: owner || coOwner ? { ...account, admin: true, coOwner: true } : account };
};

const withMinecraftName = (session: Session | null, name: string | null): Session | null => (session?.status === "signedIn" ? { ...session, account: { ...session.account, minecraftName: name ?? undefined } } : session);

export const reconnect = () => useStore.setState((s) => ({ connects: s.connects + 1, connecting: true }));

/** The page only guesses, the backend decides. */
export const passwordNeeded = () => performance.now() >= useStore.getState().confirmedUntil;
const confirmed = (left: number) => ({ confirmedUntil: performance.now() + left });
export const passwordConfirmed = (left: number) => useStore.setState(confirmed(left));

const entered = (session: Session) => ({ session, ended: false, codeStep: null, ...confirmed(session.status === "signedIn" ? session.confirmedFor : 0) });
export const setSession = (session: Session) => useStore.setState(entered(session));

/** Another session, without anything the last one saw. */
export const startSession = (session: Session) => useStore.setState({ ...entered(session), ...EMPTY, running: {}, turns: new Map(), lost: false, connecting: false });

/** This tab is signing out itself. */
let leaving = false;
function sessionEnded() {
  // Signed out here a moment before: that needs no line.
  if (accountId() === undefined) return;
  startSession({ status: "signedOut" });
  // The event can come before the answer to the own sign out.
  useStore.setState({ ended: !leaving });
}

/** One that was signed in a moment ago was ended meanwhile, or someone else signed in in another tab. */
function checkSession(session: Session) {
  const before = accountId();
  // Still nobody: the sign in page keeps its line about the last session.
  if (session.status === "signedOut" && useStore.getState().session?.status === "signedOut") return;
  if (before === undefined || accountOf({ session })?.id === before) setSession(session);
  else if (session.status === "signedOut") sessionEnded();
  else startSession(session);
}

let questions = 0;
/** The newest question whose answer counted, and the session it left. */
let counted: { question: number; session?: Session | null } = { question: 0 };
/** The last question from before another tab told something: its answer can name who was signed in before. */
let stale = 0;
let newest: Promise<boolean>;

/** Asks who is signed in: when the pages open, and for what another tab or an admin did meanwhile. The answer to the newest question wins, in whatever order they come. False when news came another way meanwhile, or from another tab: then the answer can be older and does not count. */
export const readAgain = () => (newest = ask());
async function ask() {
  const { session } = useStore.getState();
  const question = ++questions;
  const now = await api.session();
  // A newer one has its answer already, so there is nothing left to ask.
  if (question < counted.question) return true;
  // The newer one that is still open decides: asking again here would add up with many messages.
  if (question <= stale && now.status === "signedIn") return question < questions && newest.catch(() => false);
  const known = useStore.getState().session;
  if (known !== session && known !== counted.session) return false;
  checkSession(now);
  counted = { question, session: useStore.getState().session };
  return true;
}
onMustChangePassword(async () => {
  await readAgain();
  // That answer did not count when something else about the account came meanwhile.
  if (accountNow()?.ownPassword) await readAgain();
});

/** Asks until an answer counts. */
export async function askWho() {
  while (!(await readAgain()));
}
// It asks instead of believing it: an answer that comes late can be about the session before this one.
onSignedOut(askWho);

// A tab without live data hears nothing of a session that ends, and would go on showing what it has.
const tabs = new BroadcastChannel("specula-session");
// A page that still asks its first question has to hear it too. The sign in page stays as it is.
tabs.onmessage = () => {
  stale = questions;
  if (useStore.getState().session?.status !== "signedOut") void askWho().catch(() => {});
};
/** For the other tabs of this browser. */
const tellTabs = () => tabs.postMessage(null);

/** The page for an own password is up instead of what was asked for: no message about that. */
export const isHeldBack = (error: unknown) => error instanceof MustChangePasswordError && accountNow()?.ownPassword === false;

export const askForCode = (name: string, { expiresIn }: CodeNeeded) => useStore.setState({ codeStep: { name, until: performance.now() + expiresIn }, ended: false });

/** False when the name or the password is wrong. With two-factor on codeStep is there afterwards, and nobody is signed in. */
export async function signIn(name: string, password: string) {
  const answer = await api.signIn(name, password);
  if (!answer) return false;
  if (answer.status === "code") askForCode(name, answer);
  else letIn(answer);
  return true;
}

/** Null once signed in. before: what the page has to finish first. */
export async function signInCode(code: string, before: () => Promise<void>) {
  const answer = await api.signInCode(code);
  if (answer.status === "wrong") return answer;
  await before();
  letIn(answer);
  return null;
}

function letIn(session: Session) {
  setSession(session);
  tellTabs();
}

export async function signOut() {
  leaving = true;
  await api.signOut().finally(() => (leaving = false));
  startSession({ status: "signedOut" });
  tellTabs();
}

/** Null when the password or the code is wrong. This page and the other tabs of the session stay signed in, and no event tells them the new role. */
export async function giveUpOwner(account: string, typed: Typed) {
  const left = await api.giveUpOwner(account, typed);
  if (left === null) return null;
  tellTabs();
  // It is given up, also when nobody answers this.
  await askWho().catch(() => {});
  return left;
}
