import { create } from "zustand";

import { can, type Right } from "./access";
import { api, type LogLine, type Server, type ServerEvent, type Session } from "./api";

type State = {
  session: Session | null;
  servers: Server[];
  /** False until every server has arrived. */
  loaded: boolean;
  logs: Record<string, LogLine[]>;
  /** Goes up when settings changed somewhere, so an open form loads them again. */
  settingsChanged: number;
  /** The same for where the account is signed in. */
  sessionsChanged: number;
  /** The same for the activity log. */
  activityChanged: number;
  /** The same for the Discord bot. */
  discordChanged: number;
  /** The same for who the owner is. */
  ownerChanged: number;
  /** The last session was ended from elsewhere. The sign in page says so. */
  ended: boolean;
  /** On performance.now(): until then dangerous actions work without the password. */
  confirmedUntil: number;
};

export const useStore = create<State>(() => ({ session: null, servers: [], loaded: false, logs: {}, settingsChanged: 0, sessionsChanged: 0, activityChanged: 0, discordChanged: 0, ownerChanged: 0, ended: false, confirmedUntil: 0 }));

const NONE: LogLine[] = [];
export const useServer = (id: string | undefined) => useStore((s) => s.servers.find((server) => server.id === id));
// A server can be called "constructor".
const logOf = (logs: State["logs"], id: string) => (Object.hasOwn(logs, id) ? logs[id] : NONE);
export const useLog = (id: string) => useStore((s) => logOf(s.logs, id));

const accountOf = ({ session }: State) => (session?.status === "signedIn" ? session.account : null);
export const useAccount = () => useStore(accountOf);
export const accountId = () => accountOf(useStore.getState())?.id;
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
    if (event.type === "discord") return { discordChanged: s.discordChanged + 1 };
    if (event.type === "owner") return { ownerChanged: s.ownerChanged + 1, session: withOwner(s.session, event.id) };
    if (event.type === "ready") return { loaded: true };
    if (event.type === "removed") {
      const { [event.serverId]: _gone, ...logs } = s.logs;
      return { servers: s.servers.filter((old) => old.id !== event.serverId), logs };
    }
    const { server } = event;
    return { servers: s.servers.some((old) => old.id === server.id) ? s.servers.map((old) => (old.id === server.id ? server : old)) : [...s.servers, server] };
  });
}

/** Live data while signed in. Starts clean, so a reconnect never doubles the log. */
export function connect() {
  useStore.setState({ servers: [], loaded: false, logs: {} });
  return api.connect(applyEvent);
}

const withOwner = (session: Session | null, id: string): Session | null => {
  if (session?.status !== "signedIn") return session;
  const { owner: _, ...account } = session.account;
  return { ...session, account: account.id === id ? { ...account, admin: true, owner: true } : account };
};

/** The page only guesses, the backend decides. */
export const passwordNeeded = () => performance.now() >= useStore.getState().confirmedUntil;
const confirmed = (left: number) => ({ confirmedUntil: performance.now() + left });
export const passwordConfirmed = (left: number) => useStore.setState(confirmed(left));

const entered = (session: Session) => ({ session, ended: false, ...confirmed(session.status === "signedIn" ? session.confirmedFor : 0) });
export const setSession = (session: Session) => useStore.setState(entered(session));

/** Another session, without anything the last one saw. */
export const startSession = (session: Session) => useStore.setState({ ...entered(session), servers: [], loaded: false, logs: {} });

function sessionEnded() {
  // Signed out here a moment before: that needs no line.
  if (accountId() === undefined) return;
  startSession({ status: "signedOut" });
  useStore.setState({ ended: true });
}

/** What the backend says when the pages open. One that was signed in a moment ago was ended meanwhile. */
export const checkSession = (session: Session) => (session.status === "signedOut" && accountId() !== undefined ? sessionEnded() : setSession(session));

export async function signOut() {
  await api.signOut();
  startSession({ status: "signedOut" });
}
