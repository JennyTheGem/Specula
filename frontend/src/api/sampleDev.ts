import type { JoinPage } from "./joinPage";
import { CHAT, crashLines, createSample, line, pick } from "./sample";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";
import { DEFAULT_STATUS_PAGE, STATUS_PARTS, type StatusPage } from "./statusPage";
import type { Api, Server, Session } from "./types";

export type Look = "admin" | "moderator" | "helper" | "signedOut" | "setup";
export type SetupKind = "code" | "wait" | "open";
export type InviteKind = "fresh" | "soon" | "expired" | "used";
export const PUBLIC_KINDS = ["status", "statusFull", "statusOff", "map", "mapNoPlayers", "mapPrivate", "mapMember"] as const;
export type PublicKind = (typeof PUBLIC_KINDS)[number];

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

// A small sky over hills, drawn for the sample.
const PICTURE = "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAkCAIAAAC2bqvFAAABb0lEQVR42tWVSSuGURiG719y/4P7b5jneZ7naWNjY2NjY2MjIUlIEpKEJCHZmOd59jssvpQS3/ud71XnqWt/Xec8Z0DJwIdpUDn4bhrUDb2ZBs0jr6ZBx+iLadA59mwadI0/mQbdE4+mQc/Ug2nQO31vGvTN3JkG/bO3psHA3I1pMLxwbRqMLV6ZBpNLl6bBzPKFaTC/cm4aLK2dmQar66ehw2QxSywUK8R6sU1MFXPEYrFKbFSILmxsnIQIk8RMsUAsF+vEVjFFzBaLxEqxQWwX08RcsUShGLG9eRwKTBQzxHyxTKwVWxR1DkwQ0xWnF3tbR3ES6WCeWCrWiM2KaQ6sVjx2RPZjf+fQje8dbJLzHJjn2IDv+3GyexCc3zqc5xBZf2wNjcLPjsu9/b8J0uE8h8j6ozd8efGvHc5zCO6FJx3OXnjS4eyFV+fBwQuvzoODFx7ey5i88PBexuSFt+9jQC+8fR8DeuH5PxXV+wm9hExsrI+KaAAAAABJRU5ErkJggg==";

const OWN_TEXTS: JoinPage["texts"] = {
  en: { heading: "Come build with us", intro: "Hi {name}, you are one step from {server}.\nWe answer within a day.", question: "What do you like to build?", button: "Ask to join", sent: "Thanks {name}. We will message you in Discord." },
  de: { heading: "Bau mit uns", intro: "Hallo {name}, nur noch ein Schritt bis {server}.\nWir antworten innerhalb eines Tages.", question: "Was baust du gern?", button: "Anfrage schicken", sent: "Danke {name}. Wir schreiben dir in Discord." },
};

const ALL_PARTS = Object.fromEntries(STATUS_PARTS.map((part) => [part, true])) as StatusPage["parts"];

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
    job: { when: ({ nextJob }: Server) => nextJob !== null, run: ({ id }: Server) => sample.hands.hurry(id, 20) },
    jobMissed: { when: ({ nextJob }: Server) => nextJob !== null, run: ({ id }: Server) => sample.hands.hurry(id, -5 * 60) },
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
      sample.hands.setup.forget();
      // Someone may have changed or removed that account.
      if (name && lookOf(sample.hands.session()) !== look) sample.hands.restoreAccount(name);
      return sample.hands.session();
    },
    /** A new setup: before its code, after five wrong ones or after the right one. */
    setup(kind: SetupKind): Session {
      const session = dev.lookAs("setup");
      if (kind === "wait") for (let i = 0; i < 5; i++) sample.hands.setup.send("wrong");
      if (kind === "open") sample.hands.setup.send(SAMPLE_SETUP_CODE);
      return session;
    },
    /** As if the 10 minutes were over. */
    expirePassword(): Session {
      sample.hands.expirePassword();
      return sample.hands.session();
    },
    /** Something someone else did, another thing each time. */
    addActivity() {
      const server = sample.hands.servers().at(count++ % 3)?.id;
      if (!server) return sample.hands.act("mira", { kind: "signIn" });
      sample.hands.act("mira", count % 2 ? { kind: "listed", player: `Waldkauz${count}` } : { kind: "kicked", player: `Waldkauz${count}`, reason: "Took a boat that was not theirs" }, server);
    },
    addSession: () => sample.hands.addSession(),
    endSession: () => sample.hands.endSession(),
    /** A new sign-up link, its token. */
    invite(kind: InviteKind, server: string) {
      const token = `${kind}-${++count}`;
      const until = { fresh: 0, used: 0, soon: Date.now() + 15_000, expired: 1 }[kind];
      sample.hands.invites.set(token, { server, discord: "wanda.w", until, used: kind === "used" });
      return token;
    },
    /** An own look and own texts for the whitelist page. The centred one asks for no note. */
    joinLook(server: string, form: JoinPage["look"]["form"]) {
      const file = new File([Uint8Array.from(atob(PICTURE), (c) => c.charCodeAt(0))], "hills.png");
      return sample.hands.showJoinPage(server, { look: { background: null, form }, askNote: form === "side", texts: OWN_TEXTS }, file);
    },
    /** Sets a server's public pages for one state and says where to look. */
    publicPage(kind: PublicKind, server: string) {
      if (kind.startsWith("map")) {
        sample.hands.setPages(server, { map: { public: kind === "map" || kind === "mapNoPlayers", players: kind === "map" } });
        return `/map/${server}`;
      }
      const full = kind === "statusFull";
      sample.hands.setPages(server, {
        status: { ...DEFAULT_STATUS_PAGE, public: kind !== "statusOff", ...(full && { parts: ALL_PARTS, discord: "https://discord.gg/example" }) },
        map: { public: full, players: full },
      });
      return `/status/${server}`;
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
