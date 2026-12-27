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
};

export const useStore = create<State>(() => ({ session: null, servers: [], loaded: false, logs: {}, settingsChanged: 0 }));

const NONE: LogLine[] = [];
export const useServer = (id: string | undefined) => useStore((s) => s.servers.find((server) => server.id === id));
// A server can be called "constructor".
const logOf = (logs: State["logs"], id: string) => (Object.hasOwn(logs, id) ? logs[id] : NONE);
export const useLog = (id: string) => useStore((s) => logOf(s.logs, id));

export const useAccount = () => useStore((s) => (s.session?.status === "signedIn" ? s.session.account : null));
/** What the signed-in account may do on a server, or without one on the whole install. */
export function useCan(serverId?: string) {
  const account = useAccount();
  return (right: Right) => can(account, serverId, right);
}

// Trimmed in big steps, so a long log rarely shifts under someone reading it.
const KEEP = 2000;
const trim = (lines: LogLine[]) => (lines.length > KEEP * 1.5 ? lines.slice(-KEEP) : lines);

export function applyEvent(event: ServerEvent) {
  useStore.setState((s) => {
    if (event.type === "log") return { logs: { ...s.logs, [event.serverId]: trim([...logOf(s.logs, event.serverId), ...event.lines]) } };
    if (event.type === "settings") return { settingsChanged: s.settingsChanged + 1 };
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

export const setSession = (session: Session) => useStore.setState({ session });

/** Another session, without anything the last one saw. */
export const startSession = (session: Session) => useStore.setState({ session, servers: [], loaded: false, logs: {} });

export async function signOut() {
  await api.signOut();
  startSession({ status: "signedOut" });
}
