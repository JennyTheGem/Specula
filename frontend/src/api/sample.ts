import type { Api, Backup, Invite, LogLine, NewServer, Server, ServerEvent, ServerType, Session, SetupInfo } from "./types";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const HOST_MEMORY = 16;
const INVITE = 5 * MINUTE;
const TYPES: ServerType[] = ["Fabric", "NeoForge", "Forge", "Vanilla"];
const VERSIONS = ["26.4.1", "1.21.11", "1.20.1"];
const SESSION_KEY = "specula-sample-session";
const STEP = 700;

const clock = (at: number) => new Date(at).toLocaleTimeString("en-GB");
const line = (message: string, level: LogLine["level"] = "info", source = "Server thread", at = Date.now()): LogLine => ({ level, message, source, time: clock(at) });
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
// Minecraft names ignore case.
const same = (a: string) => (b: string) => a.toLowerCase() === b.toLowerCase();
const without = (names: string[], name: string) => names.filter((other) => !same(name)(other));
const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];

const CHAT = ["anyone near spawn?", "need 12 more iron", "the bridge is done", "who took my boat", "sleep pls", "brb dinner"];

const backup = (at: number, size: number, automatic = true): Backup => ({
  id: `${new Date(at).toISOString().slice(0, 19).replaceAll(":", "-")}.txt`,
  at,
  size,
  automatic,
  url: "data:text/plain,This is sample data. The real backend serves the backup here.",
});
const nightly = (now: number, count: number, size: number) => {
  const last = new Date(now).setHours(4, 0, 0, 0);
  return Array.from({ length: count }, (_, i) => backup((last > now ? last - DAY : last) - i * DAY, size - i * 0.1));
};
const mapOf = (id: string) => `/sample-map.html#${id}`;

function samples(now: number): Server[] {
  return [
    {
      id: "survival",
      name: "Survival",
      type: "Fabric",
      version: "26.4.1",
      address: "survival.example.org",
      state: "online",
      since: now - 3 * DAY - 4 * HOUR,
      restartAfterCrash: true,
      maxPlayers: 20,
      memory: { used: 4.6, limit: 6 },
      cpu: 38,
      online: ["Mossfox", "Kupferkessel", "lena_baut", "TinkerTom", "Nachtfalter"].map((name, i) => ({ name, joinedAt: now - (i * 23 + 6) * MINUTE })),
      whitelist: ["Mossfox", "Kupferkessel", "lena_baut", "TinkerTom", "Nachtfalter", "Birkenrinde", "oxid4te", "PixelPaula"],
      banned: ["xX_griefer_Xx"],
      discordNames: [
        { player: "Mossfox", discord: "mossfox" },
        { player: "Kupferkessel", discord: "kessel.k" },
        { player: "lena_baut", discord: "lena.b" },
        { player: "Nachtfalter", discord: "falter_n" },
        { player: "oxid4te", discord: "oxid" },
        { player: "PixelPaula", discord: "paula.px" },
        { player: "xX_griefer_Xx", discord: "grief3r" },
      ],
      requests: [
        { id: "r1", name: "Haselmaus", discord: "haselmaus", at: now - 18 * MINUTE },
        { id: "r2", name: "redstone_rike", discord: "rike.k", at: now - 5 * HOUR, note: "Mossfox knows me from school. I mostly build with redstone and would like to help with the storage room at spawn." },
      ],
      backups: nightly(now, 7, 2.4),
      map: mapOf("survival"),
    },
    {
      id: "creative",
      name: "Creative",
      type: "Fabric",
      version: "26.4.1",
      address: "creative.example.org",
      state: "offline",
      since: now - 19 * HOUR,
      restartAfterCrash: true,
      maxPlayers: 10,
      memory: { used: 0, limit: 3 },
      cpu: 0,
      online: [],
      whitelist: ["Mossfox", "lena_baut", "PixelPaula"],
      discordNames: [{ player: "lena_baut", discord: "lena.b" }],
      banned: [],
      requests: [],
      backups: nightly(now, 2, 0.8),
      map: null,
    },
    {
      id: "modded",
      name: "Modded",
      type: "Fabric",
      version: "1.20.1",
      address: "modded.example.org",
      state: "crashed",
      since: now - 12 * MINUTE,
      restartAfterCrash: false,
      maxPlayers: 12,
      memory: { used: 0, limit: 6 },
      cpu: 0,
      online: [],
      whitelist: ["Kupferkessel", "TinkerTom", "oxid4te"],
      discordNames: [{ player: "oxid4te", discord: "oxid" }],
      banned: [],
      requests: [],
      backups: [],
      map: null,
    },
  ];
}

function firstLogs(servers: Server[], now: number): Map<string, LogLine[]> {
  const survival = servers[0].online.map((p) => line(`${p.name} joined the game`, "info", "Server thread", p.joinedAt)).reverse();
  return new Map([
    ["survival", [...survival, line("<Mossfox> the bridge is done", "info", "Server thread", now - 4 * MINUTE), line("Can't keep up! Is the server overloaded? Running 2104ms or 42 ticks behind", "warn", "Server thread", now - 2 * MINUTE)]],
    ["creative", [line("Stopping server", "info", "Server thread", now - 19 * HOUR), line("All dimensions are saved", "info", "Server thread", now - 19 * HOUR)]],
    [
      "modded",
      [
        line("oxid4te joined the game", "info", "Server thread", now - 40 * MINUTE),
        line("Encountered an unexpected exception", "error", "Server thread", now - 12 * MINUTE),
        line("java.lang.OutOfMemoryError: Java heap space", "error", "Server thread", now - 12 * MINUTE),
        line("This crash report has been saved to: /data/crash-reports", "error", "Server thread", now - 12 * MINUTE),
      ],
    ],
  ]);
}

// "Survival 2" becomes "survival-2".
const slug = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .join("-") || "server";

export function createSampleApi(): Api {
  let servers = samples(Date.now());
  const logs = firstLogs(servers, Date.now());
  // Ids that have a folder. A removed server keeps its own.
  const folders = new Set(servers.map((s) => s.id));
  const listeners = new Set<(event: ServerEvent) => void>();
  // What is under way, so a second press joins it: backups, and starts or stops.
  const writing = new Map<string, Promise<void>>();
  const moves = new Map<string, { to: "online" | "offline"; done: Promise<void> }>();

  // /join/demo is a fresh link, /join/used one that was used. Its 5 minutes start when it is first opened.
  const invites = new Map([
    ["demo", { server: "survival", discord: "wanda.w", until: 0, used: false }],
    ["used", { server: "survival", discord: "wanda.w", until: 0, used: true }],
  ]);

  const readInvite = (token: string): Invite => {
    const invite = invites.get(token);
    const server = servers.find((s) => s.id === invite?.server);
    if (!invite || !server) return { status: "expired" };
    if (invite.used) return { status: "used" };
    invite.until ||= Date.now() + INVITE;
    const expiresIn = invite.until - Date.now();
    return expiresIn > 0 ? { status: "open", server: server.name, discord: invite.discord, expiresIn } : { status: "expired" };
  };

  const send = (event: ServerEvent) => listeners.forEach((listener) => listener(event));

  const get = (id: string) => {
    const server = servers.find((s) => s.id === id);
    if (!server) throw new Error(`No server called ${id}`);
    return server;
  };
  const change = (id: string, patch: Partial<Server>) => {
    const server = { ...get(id), ...patch };
    servers = servers.map((s) => (s.id === id ? server : s));
    send({ type: "server", server });
  };
  const log = (id: string, ...lines: LogLine[]) => {
    get(id);
    logs.set(id, [...(logs.get(id) ?? []), ...lines].slice(-2000));
    send({ type: "log", serverId: id, lines });
  };

  const move = (id: string, to: "online" | "offline", run: () => Promise<void>): Promise<void> => {
    const current = moves.get(id);
    if (current) return current.to === to ? current.done : current.done.then(() => move(id, to, run));
    if (get(id).state === to) return Promise.resolve();
    const done = run().finally(() => moves.delete(id));
    // Its server can be gone before it is through, and not every caller waits.
    done.catch(() => {});
    moves.set(id, { to, done });
    return done;
  };

  const boot = (id: string) =>
    move(id, "online", async () => {
      const { type, version } = get(id);
      change(id, { state: "starting", since: Date.now() });
      log(id, line(`Loading Minecraft ${version} with ${type}`, "info", "main"));
      await wait(STEP);
      log(id, line(`Starting minecraft server version ${version}`), line("Loading properties"));
      await wait(STEP);
      log(id, line('Preparing level "world"'));
      for (const percent of [18, 64, 100]) {
        await wait(STEP);
        log(id, line(`Preparing spawn area: ${percent}%`, "info", "Worker-Main-1"));
      }
      log(id, line('Done (4.213s)! For help, type "help"'), line("RCON running on 0.0.0.0:25575", "info", "RCON Listener"));
      const { memory } = get(id);
      change(id, { state: "online", since: Date.now(), cpu: 22, map: mapOf(id), memory: { ...memory, used: memory.limit * 0.35 } });
    });

  const stop = (id: string) =>
    move(id, "offline", async () => {
      if (get(id).state === "crashed") return change(id, { state: "offline", since: Date.now() });
      change(id, { state: "stopping", since: Date.now(), map: null });
      log(id, line("Stopping the server"), line("Saving players"));
      await wait(STEP);
      log(id, line("Saving worlds"));
      await wait(STEP);
      log(id, line("All dimensions are saved"));
      const { memory } = get(id);
      change(id, { state: "offline", since: Date.now(), online: [], cpu: 0, memory: { ...memory, used: 0 } });
    });

  // The world must not change while it is copied.
  const start = (id: string) => writing.get(id)?.then(() => boot(id)) ?? boot(id);

  const writeBackup = async (id: string) => {
    // One done move can be followed by a queued one.
    while (moves.has(id)) await moves.get(id)!.done;
    const running = get(id).state === "online";
    if (running) await stop(id);
    await wait(STEP * 3);
    const { backups } = get(id);
    change(id, { backups: [backup(Date.now(), backups[0]?.size ?? 0.6, false), ...backups] });
    if (running) void boot(id);
  };

  const leave = (id: string, player: string, message: string) => {
    const { online } = get(id);
    if (!online.some((p) => p.name === player)) return;
    log(id, line(message), line(`${player} left the game`));
    change(id, { online: online.filter((p) => p.name !== player) });
  };

  const command = async (id: string, text: string) => {
    const server = get(id);
    if (server.state !== "online") throw new Error(`${server.name} is not running`);
    log(id, line(`> ${text}`, "info", "Console"));
    const [name, ...rest] = text.split(" ");
    if (name === "stop") void stop(id);
    else if (name === "list") log(id, line(`There are ${server.online.length} of a max of ${server.maxPlayers} players online: ${server.online.map((p) => p.name).join(", ")}`));
    else if (name === "say" && rest.length) log(id, line(`[Server] ${rest.join(" ")}`));
    else if (name === "help") log(id, line("/help"), line("/list"), line("/say <message>"), line("/stop"));
    else log(id, line("Unknown or incomplete command, see below for error", "error"), line(`${text}<--[HERE]`, "error"));
  };

  // A little life on running servers.
  const tick = () => {
    for (const { id, state, memory, online, whitelist, banned, maxPlayers, cpu } of servers) {
      if (state !== "online") continue;
      const drift = (value: number, by: number, low: number, high: number) => Math.min(high, Math.max(low, value + (Math.random() - 0.5) * by));
      change(id, { cpu: drift(cpu, 12, 8, 92), memory: { ...memory, used: drift(memory.used, 0.2, memory.limit * 0.3, memory.limit * 0.92) } });
      const roll = Math.random();
      const away = whitelist.filter((name) => !online.some((p) => p.name === name) && !banned.some(same(name)));
      if (roll < 0.12 && away.length && online.length < maxPlayers) {
        const name = pick(away);
        log(id, line(`${name} joined the game`));
        change(id, { online: [{ name, joinedAt: Date.now() }, ...online] });
      } else if (roll < 0.18 && online.length > 2) {
        const { name } = online[online.length - 1];
        log(id, line(`${name} left the game`));
        change(id, { online: online.slice(0, -1) });
      } else if (roll < 0.4 && online.length) {
        log(id, line(`<${pick(online).name}> ${pick(CHAT)}`));
      }
    }
  };

  const addServer = ({ name, type, version, memory }: NewServer) => {
    const base = slug(name);
    let id = base;
    for (let n = 2; folders.has(id); n++) id = `${base}-${n}`;
    folders.add(id);
    const server: Server = {
      id,
      name,
      type,
      version,
      address: `${id}.example.org`,
      state: "offline",
      since: Date.now(),
      restartAfterCrash: true,
      maxPlayers: 20,
      memory: { used: 0, limit: memory },
      cpu: 0,
      online: [],
      whitelist: [],
      discordNames: [],
      banned: [],
      requests: [],
      backups: [],
      map: null,
    };
    servers = [...servers, server];
    send({ type: "server", server });
  };

  const removeServers = () => {
    const gone = servers;
    servers = [];
    logs.clear();
    for (const { id } of gone) send({ type: "removed", serverId: id });
  };

  const readSession = (): Session => {
    try {
      const saved = localStorage.getItem(SESSION_KEY);
      if (saved === null) return { status: "setup" };
      return saved === "" ? { status: "signedOut" } : { status: "signedIn", user: { name: saved } };
    } catch {
      return { status: "setup" };
    }
  };
  const needNoAdmin = () => {
    if (readSession().status !== "setup") throw new Error("Already set up");
  };
  const saveSession = (name: string) => {
    try {
      localStorage.setItem(SESSION_KEY, name);
    } catch {
      // Storage is blocked: the session lasts until a reload.
    }
  };

  return {
    session: async () => readSession(),
    async signIn(name, password) {
      await wait(400);
      if (password === "wrong") return null;
      saveSession(name);
      return { name };
    },
    signOut: async () => saveSession(""),
    setupInfo: async (): Promise<SetupInfo> => ({
      hostMemory: HOST_MEMORY,
      types: TYPES,
      versions: VERSIONS,
    }),
    async finishSetup(values) {
      needNoAdmin();
      await wait(600);
      needNoAdmin();
      removeServers();
      await Promise.allSettled([...writing.values(), ...[...moves.values()].map((m) => m.done)]);
      needNoAdmin();
      folders.clear();
      addServer(values.server);
      saveSession(values.user);
      return { name: values.user };
    },
    face: () => null,
    connect(onEvent) {
      listeners.add(onEvent);
      for (const server of servers) {
        onEvent({ type: "server", server });
        onEvent({ type: "log", serverId: server.id, lines: logs.get(server.id) ?? [] });
      }
      onEvent({ type: "ready" });
      const timer = setInterval(tick, 2500);
      return () => {
        clearInterval(timer);
        listeners.delete(onEvent);
      };
    },
    async addServer(values) {
      await wait(600);
      addServer(values);
    },
    async removeServer(id) {
      const { name, state } = get(id);
      if ((state !== "offline" && state !== "crashed") || writing.has(id)) throw new Error(`${name} is not stopped`);
      servers = servers.filter((s) => s.id !== id);
      logs.delete(id);
      send({ type: "removed", serverId: id });
    },
    start,
    stop,
    restart: async (id) => {
      await stop(id);
      await start(id);
    },
    setRestartAfterCrash: async (id, on) => change(id, { restartAfterCrash: on }),
    command,
    async kick(id, player, reason) {
      const { state, online } = get(id);
      if (state !== "online" || !online.some((p) => p.name === player)) throw new Error(`${player} is not online`);
      leave(id, player, `Kicked ${player}: ${reason || "Kicked by an operator"}`);
    },
    async ban(id, player) {
      leave(id, player, `Banned ${player}: Banned by an operator`);
      const { banned, whitelist } = get(id);
      change(id, { banned: [player, ...without(banned, player)], whitelist: without(whitelist, player) });
    },
    unban: async (id, player) => change(id, { banned: without(get(id).banned, player) }),
    allow: async (id, player) => change(id, { whitelist: [player, ...without(get(id).whitelist, player)] }),
    disallow: async (id, player) => change(id, { whitelist: without(get(id).whitelist, player) }),
    // A second press joins the backup that is being written.
    createBackup(id) {
      const done = writing.get(id) ?? writeBackup(id).finally(() => writing.delete(id));
      writing.set(id, done);
      return done;
    },
    deleteBackup: async (id, backupId) => change(id, { backups: get(id).backups.filter((b) => b.id !== backupId) }),
    async answerRequest(id, requestId, accept) {
      const { requests, whitelist, discordNames } = get(id);
      const request = requests.find((r) => r.id === requestId);
      if (!request) throw new Error("This request was answered already");
      change(id, {
        requests: requests.filter((r) => r !== request),
        ...(accept && {
          whitelist: [request.name, ...without(whitelist, request.name)],
          discordNames: [{ player: request.name, discord: request.discord }, ...discordNames.filter((d) => !same(request.name)(d.player))],
        }),
      });
    },
    async invite(token) {
      await wait(300);
      return readInvite(token);
    },
    async requestJoin(token, name, note) {
      await wait(500);
      const invite = readInvite(token);
      if (invite.status !== "open") return invite.status;
      const open = invites.get(token)!;
      const { requests, whitelist } = get(open.server);
      if (whitelist.some(same(name))) return "listed";
      open.used = true;
      // One open request per Discord user, the newest counts.
      const others = requests.filter((r) => r.discord !== open.discord);
      change(open.server, { requests: [{ id: `r${Date.now()}`, name, discord: open.discord, at: Date.now(), note: note || undefined }, ...others] });
      return "sent";
    },
  };
}
