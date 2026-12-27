import { CHAT, crashLines, createSample, line, pick } from "./sample";
import type { Api, Server, Session } from "./types";

export type Look = "admin" | "moderator" | "helper" | "signedOut" | "setup";
export type InviteKind = "fresh" | "soon" | "expired" | "used";

const NAMES: Record<Look, string | null> = { admin: "admin", moderator: "mira", helper: "jonas", signedOut: "", setup: null };

export function lookOf(session: Session): Look {
  if (session.status !== "signedIn") return session.status;
  const { admin, servers } = session.account;
  if (admin) return "admin";
  return Object.values(servers).includes("moderator") ? "moderator" : "helper";
}

// The hard ones for contrast, and back to none.
const ACCENTS = [null, "#ffee00", "#ffffff", "#000000", "#0000ff"];

const running = ({ state }: Server) => state === "online";
const busy = (server: Server) => running(server) && server.online.length > 0;
const free = (server: Server) => running(server) && !server.countdown;

/** The sample with a second way in for the dev tools, past the rights. The api itself keeps them. */
export function createSampleDev() {
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());
  let sample = createSample(changed);
  let answers = { fail: false, slow: false };
  let count = 0;
  // Goes up with each new session or sample. A slow action from before is dropped.
  let turn = 0;

  const call =
    (key: keyof Api) =>
    async (...args: never[]) => {
      const from = turn;
      if (answers.slow) await new Promise((resolve) => setTimeout(resolve, 2000));
      if (turn !== from) throw new Error("Another session started");
      if (answers.fail) throw new Error("Every action fails");
      return (sample.api[key] as (...args: never[]) => unknown)(...args);
    };
  const api = {
    ...Object.fromEntries((Object.keys(sample.api) as (keyof Api)[]).map((key) => [key, call(key)])),
    session: () => sample.api.session(),
    face: (name) => sample.api.face(name),
    connect: (onEvent) => sample.api.connect(onEvent),
  } as Api;

  const request = ({ id, requests }: Server, note?: string) => {
    const name = `Waldkauz${++count}`;
    sample.hands.change(id, { requests: [{ id: `dev${count}`, name, discord: name.toLowerCase(), at: Date.now(), note }, ...requests] });
  };

  /** What can happen to a server, and when. */
  const triggers = {
    join: {
      when: (server: Server) => running(server) && server.online.length < server.maxPlayers,
      run({ id, online, whitelist }: Server) {
        const name = whitelist.find((other) => !online.some((p) => p.name === other)) ?? `Waldkauz${++count}`;
        sample.hands.log(id, line(`${name} joined the game`));
        sample.hands.change(id, { online: [{ name, joinedAt: Date.now() }, ...online] });
      },
    },
    leave: { when: busy, run: ({ id, online }: Server) => sample.hands.leave(id, online[0].name, `${online[0].name} lost connection: Disconnected`) },
    chat: { when: busy, run: ({ id, online }: Server) => sample.hands.log(id, line(`<${pick(online).name}> ${pick(CHAT)}`)) },
    request: { when: () => true, run: (server: Server) => request(server) },
    requestNote: { when: () => true, run: (server: Server) => request(server, "Mossfox told me about you, I mostly build with redstone") },
    lag: { when: running, run: ({ id }: Server) => sample.hands.log(id, line("Can't keep up! Is the server overloaded? Running 5012ms or 100 ticks behind", "warn")) },
    error: { when: () => true, run: ({ id }: Server) => sample.hands.log(id, line("Failed to save chunk [12, -7]", "error", "IO-Worker-3")) },
    lines: { when: () => true, run: ({ id }: Server) => sample.hands.log(id, ...Array.from({ length: 200 }, (_, i) => line(`Saved chunk ${i + 1} of 200`))) },
    load: { when: running, run: ({ id, memory }: Server) => sample.hands.change(id, { cpu: 97, memory: { ...memory, used: memory.limit * 0.95 } }) },
    restartNeeded: { when: (server: Server) => running(server) && !server.restartNeeded, run: ({ id }: Server) => sample.hands.change(id, { restartNeeded: true }) },
    backup: {
      when: ({ backingUp }: Server) => !backingUp,
      run: ({ id }: Server) => void sample.hands.backUp(id).catch(() => {}),
    },
    accent: { when: () => true, run: ({ id, accent }: Server) => sample.hands.change(id, { accent: ACCENTS[(ACCENTS.indexOf(accent) + 1) % ACCENTS.length] }) },
    crash: {
      when: running,
      run({ id, memory }: Server) {
        sample.hands.log(id, ...crashLines());
        sample.hands.change(id, { state: "crashed", since: Date.now(), online: [], cpu: 0, map: null, memory: { ...memory, used: 0 } });
      },
    },
    countdown: { when: free, run: ({ id }: Server) => sample.hands.plan(id, "restart", 12) },
    countdownLong: { when: free, run: ({ id }: Server) => sample.hands.plan(id, "backup", 10 * 60, "Finish your builds, the backup takes a moment") },
    countdownCancel: { when: ({ countdown }: Server) => countdown !== null, run: ({ id }: Server) => sample.hands.cancelPlan(id) },
    online: {
      when: ({ state }: Server) => state !== "online" && state !== "starting",
      run: ({ id }: Server) => void sample.hands.start(id).catch(() => {}),
    },
  };

  const dev = {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    servers: () => sample.hands.servers(),
    session: () => sample.hands.session(),
    lookAs(look: Look): Session {
      const name = NAMES[look];
      turn++;
      sample.hands.saveSession(name);
      // Someone may have changed or removed that account.
      if (name && lookOf(sample.hands.session()) !== look) sample.hands.restoreAccount(name);
      return sample.hands.session();
    },
    /** A new sign-up link, its token. */
    invite(kind: InviteKind, server: string) {
      const token = `${kind}-${++count}`;
      const until = { fresh: 0, used: 0, soon: Date.now() + 15_000, expired: 1 }[kind];
      sample.hands.invites.set(token, { server, discord: "wanda.w", until, used: kind === "used" });
      return token;
    },
    triggers,
    answers: () => answers,
    setAnswers(patch: Partial<typeof answers>) {
      answers = { ...answers, ...patch };
      changed();
    },
    addServers() {
      for (let i = 0; i < 5; i++) sample.hands.addServer({ name: `Realm ${sample.hands.servers().length + 1}`, type: "Fabric", version: "26.4.1", memory: 2 });
    },
    removeServers: () => sample.hands.removeServers(),
    /** A whole new sample. What still runs in the old one stays there, so connect again. */
    reset() {
      turn++;
      sample.hands.end();
      sample = createSample(changed);
      changed();
    },
  };
  return { api, dev };
}
