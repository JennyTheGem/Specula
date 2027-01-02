import { CALLS, type Calls } from "../../../shared/calls.ts";
import { ruleTime, UNTIL_RULES } from "../../../shared/gameRules.ts";
import { offeredVersions, SERVER_TYPES, versionChange, versionRow } from "../../../shared/minecraftVersions.ts";
import { LEAST_MEMORY, newServerId, OWN_MEMORY } from "../../../shared/newServer.ts";
import { botFor, eventFor, mayBanThere, mayTie } from "../../../shared/visible.ts";
import { isAccent } from "../accent";
import { can, isPassword, isRaise, isUserName, managesAny, maySave, roleOn, type Right } from "../access";
import { backupsAfter } from "../backups";
import { codeKind } from "../codeKind";
import { isBanTime } from "../banTime";
import { checkAnnounce, plain, type PlannedAction } from "../countdown";
import { isLinkPlan, MAX_LINKS, USUAL_LINK } from "../joinLinks";
import { countFrom, isReportText, MAX_PAGE_REPORTS, PAGE_REPORTS_AN_HOUR, typedBy } from "../reports";
import { answered, isShutOut, listed, MAX_REQUESTS, waitAfterDecline, withRequest } from "../joinRequests";
import { isPlayerName, isServerName, MAX_REASON } from "../playerName";
import { commandProblem, lineProblem, tidyCommand } from "../savedCommands";
import { areJobs, DAILY_BACKUP, nextRun, plansBackups, type Job } from "../schedule";
import { differing, isAddress, isKeep, nameProblem } from "../serverRules";
import { SAVED_ON } from "../settingsTabs";
import { accountAdded, accountChanged, changedParts, type By, type Deed } from "./activity";
import { ApiError, ConfirmError, MustChangePasswordError, NotOwnPasswordError, SamePasswordError, TooOldError } from "./confirm";
import { bansIn, isBotToken, takesReports, takesRequests } from "./discord";
import { DEFAULT_GAME, DEFAULT_RULES, isGameValue, readGame, type Game, type GameSettings, type SavedGame, type WorldRules } from "./game";
import { tidyNote, type JoinPage } from "./joinPage";
import { strangersMap } from "./mapPage";
import { publicLook } from "./pageLook";
import { createActivity } from "./sampleActivity";
import { createEndTimers } from "./sampleBans";
import { createCountdowns } from "./sampleCountdown";
import { createCrashes } from "./sampleCrash";
import { createHours } from "./sampleHours";
import { createSampleDiscord } from "./sampleDiscord";
import { withoutPlayer } from "./sampleForget";
import { SAMPLE_ICON } from "./sampleIcon";
import { createLinks } from "./sampleLinks";
import { createMaintenances } from "./sampleMaintenance";
import { createMods } from "./sampleMods";
import { createSamplePages, type Pages } from "./samplePages";
import { createPlayers } from "./samplePlayers";
import { publicStatus } from "./statusPage";
import { createSchedules } from "./sampleSchedule";
import { createSampleSessions } from "./sampleSessions";
import { createSampleSetup } from "./sampleSetup";
import { stored } from "./sampleStore";
import { createSampleTwoFactor } from "./sampleTwoFactor";
import type { Access, Account, Api, Backup, Ban, CopyProblem, Invite, JoinNote, LinkPlan, LogLine, NewServer, Role, Server, ServerEvent, ServerSettings, ServerType, Session, SettingsChanges, SetupInfo, SignedIn, Typed } from "./types";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const HOST_MEMORY = 16;
const HOST_CORES = 8;
const TIME_ZONE = "Europe/Berlin";
const INVITE = 5 * MINUTE;
const SESSION_KEY = "specula-sample-session";
const STEP = 700;
const KEEP = 10;
const CONFIRMED = 10 * MINUTE;
/** So many wrong passwords in a row end a session. */
const LAST_WRONG = 20;

const clock = (at: number) => new Date(at).toLocaleTimeString("en-GB");
export const line = (message: string, level: LogLine["level"] = "info", source = "Server thread", at = Date.now()): LogLine => ({ level, message, source, time: clock(at) });
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
// Minecraft names ignore case.
const same = (a: string) => (b: string) => a.toLowerCase() === b.toLowerCase();
const without = (names: string[], name: string) => names.filter((other) => !same(name)(other));
export const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];

export const CHAT = ["anyone near spawn?", "need 12 more iron", "the bridge is done", "who took my boat", "sleep pls", "brb dinner"];

const FABRIC: Backup["ran"] = { type: "Fabric", version: "26.4.1" };
const backup = (at: number, size: number, automatic = true, ran: Backup["ran"] = FABRIC): Backup => ({
  id: `${new Date(at).toISOString().slice(0, 19).replaceAll(":", "-")}.txt`,
  at,
  size,
  automatic,
  ran,
});
const nightly = (now: number, count: number, size: number) => {
  const last = new Date(now).setHours(4, 0, 0, 0);
  return Array.from({ length: count }, (_, i) => backup((last > now ? last - DAY : last) - i * DAY, size - i * 0.1));
};
export const crashLines = (at = Date.now()) =>
  ["Encountered an unexpected exception", "java.lang.OutOfMemoryError: Java heap space", "This crash report has been saved to: /data/crash-reports"].map((message) => line(message, "error", "Server thread", at));
const mapOf = (id: string) => `/sample-map.html?${id}&players`;

function samples(now: number): Omit<Server, "mods" | "icon">[] {
  return [
    {
      id: "survival",
      name: "Survival",
      type: "Fabric",
      version: "26.4.1",
      world: { type: "Fabric", version: "26.4.1" },
      address: "survival.example.org",
      accent: null,
      state: "online",
      since: now - 3 * DAY - 4 * HOUR,
      restartAfterCrash: true,
      nextTryAt: null,
      stopOnLowDisk: true,
      restartNeeded: false,
      trouble: null,
      maxPlayers: 20,
      memory: { used: 4.6, limit: 6, saved: 6 },
      cpu: 38,
      online: ["Mossfox", "Kupferkessel", "lena_baut", "TinkerTom", "Nachtfalter"].map((name, i) => ({ name, joinedAt: now - (i * 23 + 6) * MINUTE })),
      onlineKnown: true,
      whitelist: ["Mossfox", "Kupferkessel", "lena_baut", "TinkerTom", "Nachtfalter", "Birkenrinde", "oxid4te", "PixelPaula"],
      banned: [{ player: "xX_griefer_Xx", until: now + 2 * DAY, reason: "Took apart three houses at spawn", discord: "done" }],
      operators: ["Mossfox"],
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
        { id: "r3", name: "Moosbart", discord: null, at: now - 26 * HOUR, note: "lena_baut sent me the link, we build together on another server." },
      ],
      reports: [
        { id: "p1", from: "discord", player: "TinkerTom", discord: null, by: "lena.b", at: now - 42 * MINUTE, text: "Took iron from my chest at the harbour again. I asked in chat and got no answer.\nIt is the chest next to the blue boat." },
        { id: "p2", from: "discord", player: "oxid4te", discord: "oxid", by: "kessel.k", at: now - 28 * HOUR, text: "Keeps building into my farm although I put up a fence." },
      ],
      discordBans: "Mossfox & Friends",
      links: [{ id: "l1", name: "", by: "mira", at: now - 2 * DAY, until: now + 5 * DAY, uses: 5, used: 1, direct: false, note: "optional" }, { id: "l2", name: "Pinned in the forum", by: "admin", at: now - 40 * DAY, until: null, uses: null, used: 12, direct: false, note: "required" }],
      joinNote: "optional",
      backups: nightly(now, 7, 2.4),
      backingUp: false,
      restoring: null,
      restored: null,
      map: mapOf("survival"),
      countdown: null,
      maintenance: null,
      nextJob: null,
      commands: [
        { id: "c1", name: "Who is on", command: "list" },
        { id: "c2", name: "Say hello", command: "say Welcome to Survival" },
        { id: "c3", name: "Tidy spawn", command: "say Please keep spawn tidy" },
      ],
    },
    {
      id: "creative",
      name: "Creative",
      type: "Fabric",
      version: "26.4.1",
      world: { type: "Fabric", version: "26.4.1" },
      address: "creative.example.org",
      accent: "#8b5ef4",
      state: "offline",
      since: now - 19 * HOUR,
      restartAfterCrash: true,
      nextTryAt: null,
      stopOnLowDisk: true,
      restartNeeded: false,
      trouble: null,
      maxPlayers: 10,
      memory: { used: 0, limit: 3, saved: 3 },
      cpu: 0,
      online: [],
      onlineKnown: true,
      whitelist: ["Mossfox", "lena_baut", "PixelPaula"],
      discordNames: [{ player: "lena_baut", discord: "lena.b" }],
      banned: [],
      operators: ["Mossfox", "lena_baut"],
      requests: [],
      links: [],
      joinNote: "optional",
      reports: null,
      discordBans: null,
      // The older one is from before an update.
      backups: nightly(now, 2, 0.8).map((one, i) => (i ? { ...one, ran: { type: "Fabric", version: "1.21.11" } } : one)),
      backingUp: false,
      restoring: null,
      restored: null,
      map: null,
      countdown: null,
      maintenance: null,
      nextJob: null,
      commands: [],
    },
    {
      id: "modded",
      name: "Modded",
      type: "Fabric",
      version: "1.20.1",
      world: { type: "Fabric", version: "1.20.1" },
      address: "modded.example.org",
      accent: null,
      state: "crashed",
      since: now - 12 * MINUTE,
      restartAfterCrash: false,
      nextTryAt: null,
      stopOnLowDisk: true,
      restartNeeded: false,
      trouble: null,
      maxPlayers: 12,
      memory: { used: 0, limit: 6, saved: 6 },
      cpu: 0,
      online: [],
      onlineKnown: true,
      whitelist: ["Kupferkessel", "TinkerTom", "oxid4te"],
      discordNames: [{ player: "oxid4te", discord: "oxid" }],
      banned: [],
      operators: [],
      requests: [],
      links: [],
      joinNote: "optional",
      reports: null,
      discordBans: null,
      backups: [],
      backingUp: false,
      restoring: null,
      restored: null,
      map: null,
      countdown: null,
      maintenance: null,
      nextJob: null,
      commands: [],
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
      [line("oxid4te joined the game", "info", "Server thread", now - 40 * MINUTE), ...crashLines(now - 12 * MINUTE)],
    ],
  ]);
}

/** Who the main owner is stands beside the accounts, so there can never be two. */
type Kept = Access & Pick<Account, "id" | "name" | "ownPassword" | "minecraftName">;
const OWNER = "a1";
/** finja, another owner. */
const CO_OWNER = "a7";
const ALL_ON: Calls = { skins: true, versions: true };
const people = (): Kept[] => [
  { id: "a1", name: "owner", admin: true, servers: {}, ownPassword: true, minecraftName: "Kupferkessel" },
  { id: "a2", name: "mira", admin: false, servers: { survival: "moderator", creative: "moderator" }, ownPassword: true },
  { id: "a3", name: "jonas", admin: false, servers: { survival: "helper" }, ownPassword: true },
  { id: "a4", name: "admin", admin: true, servers: {}, ownPassword: true, minecraftName: "Nachtfalter" },
  { id: "a5", name: "lotte", admin: true, servers: {}, ownPassword: false },
  { id: "a6", name: "nora", admin: false, servers: { survival: "admin", creative: "helper" }, ownPassword: true },
  { id: CO_OWNER, name: "finja", admin: true, servers: {}, ownPassword: true },
];

const isWhole = (value: unknown, max: number, min = 1) => Number.isInteger(value) && Number(value) >= min && Number(value) <= max;
/** One question per field that can be saved. A name is also compared with the other servers. */
const CHECKS: Record<keyof ServerSettings["general"], (value: unknown) => boolean> = {
  name: (value) => typeof value === "string",
  accent: (value) => value === null || isAccent(value),
  address: (value) => typeof value === "string" && isAddress(value),
  type: (value) => SERVER_TYPES.includes(value as ServerType),
  // Which type has it is asked together with the type.
  version: (value) => typeof value === "string",
  memory: (value) => isWhole(value, HOST_MEMORY, LEAST_MEMORY),
  cpu: (value) => value === null || isWhole(value, HOST_CORES),
  restartAfterCrash: (value) => typeof value === "boolean",
};

const isRight = (section: string, key: string, value: unknown) => {
  if (section === "general") return Object.hasOwn(CHECKS, key) && CHECKS[key as keyof typeof CHECKS](value);
  if (section === "maintenance") return (key === "operators" || key === "admins") && typeof value === "boolean";
  if (section === "backups") return key === "keep" && isKeep(value);
  if (section === "schedule") return key === "jobs" && areJobs(value);
  return isGameValue(section as keyof Game, key, value);
};

const SKIPPED: Job = { id: "j2", action: "restart", days: [6], time: "12:00", on: true, wait: 5 * 60 };
const firstJobs = (): [string, Job[]][] => [
  [
    "survival",
    [
      { id: "j1", ...DAILY_BACKUP },
      SKIPPED,
      { id: "j3", action: "restart", days: [1, 2, 3, 4, 5], time: "06:00", on: false, wait: 15 * 60 },
    ],
  ],
  ["creative", [{ id: "j1", ...DAILY_BACKUP, days: [3, 7], wait: 0 }]],
];

type StoredGame = { game: Omit<SavedGame, "maxPlayers">; rules: WorldRules };
const newGame = (game: Partial<GameSettings> = {}, rules: Partial<WorldRules> = {}): StoredGame => ({
  game: { ...DEFAULT_GAME, seed: "-4172144997902289642", ...game },
  rules: { ...DEFAULT_RULES, ...rules },
});
const firstGames = () =>
  new Map([
    ["survival", newGame({ icon: SAMPLE_ICON, messageTop: "Survival with friends", messageBottom: "New season, the map is still empty", resourcePack: "https://packs.example.org/survival.zip", idleKick: 30, difficulty: "normal", worldBorder: 10_000 }, { mobGriefing: false, sleepPercent: 50 })],
    ["creative", newGame({ messageTop: "Build whatever you like", difficulty: "peaceful", gameMode: "creative", forceGameMode: true, pvp: false, monsters: false, commandBlocks: true, spawnProtection: 0, seed: "2151901553968352745" }, { fireSpread: false, dayNight: false, weather: false, phantoms: false })],
    ["modded", newGame({ messageTop: "Modded hardcore", difficulty: "hard", hardcore: true, viewDistance: 8, simulationDistance: 6, seed: "8678942899319966093" })],
  ]);

/** The api, and the hands behind it for the dev tools: those ask for no right. */
export function createSample(changed = () => {}) {
  const mods = createMods();
  // Saved while the server ran: used once it stopped or starts again.
  const waiting = new Map<string, Pick<SettingsChanges, "general" | "game">>();
  // Without the player limit, that one is Server.maxPlayers.
  const games = firstGames();
  const gameOf = (id: string) => games.get(id) ?? newGame();
  /** As it is saved, whether it runs yet or not. */
  const iconOf = (id: string) => ({ ...readGame(gameOf(id).game), ...waiting.get(id)?.game }).icon;
  let servers: Server[] = samples(Date.now()).map((server) => ({ ...server, icon: iconOf(server.id), mods: mods.of(server) }));
  const logs = firstLogs(servers, Date.now());
  // Ids that have a folder. A removed server keeps its own.
  const folders = new Set(servers.map((s) => s.id));
  let accounts = people();
  let owner = OWNER;
  let allowed: Calls = ALL_ON;
  /** The ids of the other owners. */
  const coOwners = new Set([CO_OWNER]);
  let nextAccount = accounts.length + 1;
  const removedNames = new Set<string>();
  const COPY_PROBLEMS: CopyProblem[] = ["full", "folder", "broken", "unknown"];
  let ownCopy: CopyProblem | null = null;
  const streams = new Set<{ account: string; onEvent: (event: ServerEvent) => void }>();
  let lastCommand = 3;
  let lastRequest = 3;
  let lastReport = 2;
  // When this browser, the one address here, sent one from the report page.
  let pageReports: number[] = [];
  // What is under way, so a second press joins it: backups, and starts or stops.
  const writing = new Map<string, Promise<void>>();
  const cores = new Map<string, number | null>([["survival", 4]]);
  const keeps = new Map<string, number>();
  /** The memory limit each had when it crashed last. */
  const crashedWith = new Map<string, number>();
  // Someone chose to keep fewer: the next backup makes it so.
  const fewer = new Set<string>();
  const moves = new Map<string, { to: "online" | "offline"; done: Promise<void> }>();

  const pages = createSamplePages();
  // Per server, when a Discord name was declined: the sample knows no Discord ids.
  const declines = new Map<string, Map<string, number>>();
  const joinPage = (id: string) => pages.of(id).join;
  const linksOf = (id: string) => (joinPage(id).links ? links.of(id) : null);
  /** Those that may be made or ended now. */
  const usableLinks = (id: string) => {
    const open = linksOf(get(id).id);
    if (!open) throw new Error("Invite links are off");
    return open;
  };
  const players = createPlayers(servers, TIME_ZONE);
  const hours = createHours(servers, TIME_ZONE);
  const twoFactor = createSampleTwoFactor([CO_OWNER], (id) => {
    const account = accounts.find((a) => a.id === id);
    if (account) activity.add(account, { kind: "codeMissing" });
  });
  const activity = createActivity(servers, Date.now(), {
    knows: (id, player) => servers.some((s) => s.id === id && players.info(s, player, true, shownOf(id, player)) !== null),
    isThere: (id) => accounts.some((a) => a.id === id),
    changed: () => send({ type: "activity" }),
  });

  const discord = createSampleDiscord(Date.now(), () => {
    send({ type: "discord" });
    for (const { id, reports, discordBans } of servers) {
      const now = bansIn(discord.read(), discord.of(id));
      if ((reportsOf(id) === null) !== (reports === null) || now !== discordBans) change(id, { reports: reportsOf(id), discordBans: now });
      banInDiscord(id);
    }
  });
  // The bot does what waits a moment later, once it is online.
  const banning = new Map<string, ReturnType<typeof setTimeout>>();
  // The Discord server each ban was asked for, it stays when the server gets another one.
  const askedIn = new Map<string, string | null>();
  // Who is behind a running ban of a forgotten player: it still shuts them out, whatever name they type.
  const stillOut = new Map<string, Server["discordNames"]>();
  /** What was kept for a ban goes with it. */
  const dropEnded = (id: string, banned: Ban[]) => {
    const lasts = (player: string) => banned.some((ban) => same(player)(ban.player));
    stillOut.set(id, (stillOut.get(id) ?? []).filter(({ player }) => lasts(player)));
    for (const asked of askedIn.keys()) if (asked.startsWith(`${id}/`) && !lasts(asked.slice(id.length + 1))) askedIn.delete(asked);
  };
  const behind = ({ id, banned, discordNames }: Server) => ({ banned, discordNames: [...discordNames, ...(stillOut.get(id) ?? [])] });
  const banInDiscord = (id: string) => {
    const state = discord.read()?.state;
    if ((state && state !== "online") || !get(id).banned.some((ban) => ban.discord === "waiting")) return;
    clearTimeout(banning.get(id));
    banning.set(id, setTimeout(() => {
      const server = servers.find((one) => one.id === id);
      const bot = discord.read();
      if (!server || (bot && bot.state !== "online")) return;
      const may = (player: string) => bot?.guilds.some((guild) => guild.mayBan && guild.id === askedIn.get(`${id}/${player}`));
      change(id, { banned: server.banned.map((ban) => (ban.discord === "waiting" ? { ...ban, discord: may(ban.player) ? "done" : "failed" } : ban)) });
    }, 1500));
  };
  /** Off with some open: those stay until they are closed. */
  const reportsOf = (id: string, open = get(id).reports ?? []) => (open.length || takesReports(discord.read(), discord.of(id)) || pages.of(id).report.public ? open : null);

  // /join/demo is a fresh link, /join/used one that was used. Its 5 minutes start when it is first opened. Only the dev tools give one a note of its own.
  const invites = new Map<string, { server: string; discord: string; until: number; used: boolean; note?: JoinNote }>([
    ["demo", { server: "survival", discord: "wanda.w", until: 0, used: false }],
    ["used", { server: "survival", discord: "wanda.w", until: 0, used: true }],
  ]);

  const opened = (server: Server, discordName: string | null, direct: boolean, note: JoinNote, until: number | null): Invite => {
    const { look, texts } = joinPage(server.id);
    return { status: "open", server: server.name, accent: server.accent, icon: server.icon, discord: discordName, player: null, direct, expiresIn: until && until - Date.now(), page: { look: publicLook(look), note, texts } };
  };

  const links = createLinks(servers, (name) => accounts.find((a) => a.name === name)!.id);
  /** Neither the bot nor its switch counts for a link of the team. */
  const readLink = (token: string): Invite | null => {
    const link = links.find(token);
    if (!link) return null;
    if (!joinPage(link.server).links) return { status: "expired" };
    return link.uses !== null && link.used >= link.uses ? { status: "used" } : opened(get(link.server), null, link.direct, link.note, null);
  };

  const readInvite = (token: string): Invite => {
    const link = readLink(token);
    if (link) return link;
    const invite = invites.get(token);
    const server = servers.find((s) => s.id === invite?.server);
    if (!invite || !server) return { status: "expired" };
    if (invite.used) return { status: "used" };
    if (!takesRequests(discord.read(), discord.of(server.id))) return { status: "expired" };
    if (waitAfterDecline(declines.get(server.id)?.get(invite.discord), joinPage(server.id).waitHours, Date.now())) return { status: "expired" };
    invite.until ||= Date.now() + INVITE;
    return invite.until > Date.now() ? opened(server, invite.discord, false, invite.note ?? joinPage(server.id).note, invite.until) : { status: "expired" };
  };

  const setup = createSampleSetup();
  const store = stored(SESSION_KEY);
  const sessions = createSampleSessions(Date.now());
  // A reload forgets every account but the first ones, so the name is saved with its access. A name alone is an admin who typed the password long ago.
  const saved = (): { name: string | null; access: Access & Pick<Account, "minecraftName">; nameless?: boolean; owns?: boolean; coOwns?: boolean; ownPassword: boolean; saysOwn?: boolean; twoFactor?: boolean; typedAt: number; signedInAt?: number } => {
    const text = store.get();
    try {
      const value = JSON.parse(text ?? "");
      if (typeof value?.name === "string") return { name: value.name, access: { admin: value.admin === true, servers: realRoles(Object(value.servers)), ...(value.admin === true && isPlayerName(value.minecraftName) && { minecraftName: value.minecraftName }) }, nameless: value.minecraftName === null, owns: value.admin === true && value.owner === true, coOwns: typeof value.coOwner === "boolean" && value.owner !== true ? value.admin === true && value.coOwner : undefined, ownPassword: value.ownPassword !== false, saysOwn: typeof value.ownPassword === "boolean", twoFactor: typeof value.twoFactor === "boolean" ? value.twoFactor : undefined, typedAt: Number(value.typedAt) || 0, signedInAt: Number(value.signedInAt) || undefined };
    } catch {
      // It is a name alone.
    }
    return { name: text, access: { admin: true, servers: {} }, ownPassword: true, typedAt: 0 };
  };
  const savedName = () => saved().name;
  const saveSession = (name: string | null, typedAt = Date.now(), signedInAt = Date.now()) => {
    const account = name ? named(name) : undefined;
    store.set(account ? JSON.stringify({ name, admin: account.admin, servers: account.servers, owner: account.id === owner, coOwner: coOwners.has(account.id), ownPassword: account.ownPassword, twoFactor: twoFactor.isOn(account.id), minecraftName: account.minecraftName ?? null, typedAt, signedInAt }) : name);
  };
  const signedInAt = () => saved().signedInAt ?? sessions.longAgo;
  /** In a row in this session. */
  let wrongOnes = 0;
  /** The password was typed again in the same session. */
  const typedAgain = (typedAt?: number) => {
    if (typedAt === undefined) wrongOnes = 0;
    saveSession(savedName(), typedAt, signedInAt());
  };

  const named = (name: string) => accounts.find((a) => same(name)(a.name));
  // Any name works on sample data. An unknown one is a new admin.
  const accountFor = (name: string, access: Access & Pick<Account, "minecraftName"> = { admin: true, servers: {} }, owns = false, ownPassword = true): Kept | null => {
    const known = named(name);
    if (known || removedNames.has(name.toLowerCase())) return known ?? null;
    const account: Kept = { id: `a${nextAccount++}`, name, ...access, ownPassword };
    accounts = [...accounts, account];
    oneNameEach([name]);
    if (owns) owner = account.id;
    return account;
  };
  /** These keep their Minecraft name, whoever else has the same one loses it. */
  const oneNameEach = (names: string[]) => {
    const taken = accounts.flatMap(({ name, minecraftName }) => (minecraftName && names.includes(name) ? [minecraftName] : []));
    accounts = accounts.map((a) => (names.includes(a.name) || !taken.some((player) => same(player)(a.minecraftName ?? "")) ? a : { ...a, minecraftName: undefined }));
  };
  const signedIn = () => {
    const { name, access, owns, coOwns, ownPassword, saysOwn, twoFactor: hasCodes } = saved();
    const account = name ? accountFor(name, access, owns, ownPassword) : null;
    // Turned on or off before a reload.
    if (account && hasCodes !== undefined) twoFactor.set(account.id, hasCodes);
    // Given up in another tab, or given before a reload.
    if (account?.admin && coOwns !== undefined && account.id !== owner) coOwners[coOwns ? "add" : "delete"](account.id);
    if (!account || !saysOwn || account.ownPassword === ownPassword) return account;
    // Changed in another tab, which has a sample of its own.
    const now = { ...account, ownPassword };
    accounts = accounts.map((a) => (a === account ? now : a));
    return now;
  };
  /** For every call but session, changePassword and signOut. */
  const withOwnPassword = () => {
    const account = signedIn();
    if (account && !account.ownPassword) throw new MustChangePasswordError();
    return account;
  };

  /** Throws unless the signed-in account has the right. */
  const need = (right: Right, id?: string) => {
    const account = withOwnPassword();
    if (can(account, id, right)) return account!;
    throw new Error(id !== undefined && !can(account, id, "answer") ? `No server called ${id}` : "Not allowed");
  };

  /** Throws unless they manage the install or at least one server. */
  const needAny = () => {
    const account = withOwnPassword();
    if (account && managesAny(account)) return account;
    throw new Error("Not allowed");
  };

  /** As the backend refuses it: an overall admin and another owner too. */
  const needMainOwner = () => {
    const account = withOwnPassword();
    if (account && account.id === owner) return account;
    throw new ApiError("forbidden");
  };

  const confirmedFor = () => {
    const left = saved().typedAt + CONFIRMED - Date.now();
    // More than that: the clock was set back.
    return left > CONFIRMED ? 0 : Math.max(0, left);
  };
  /** Comes last, right before a dangerous action does its work. */
  const needPassword = () => {
    if (confirmedFor() === 0) throw new ConfirmError();
  };
  const isRightPassword = (password: unknown) => {
    // To see what the pages say to these answers.
    if (password === "wait") throw new ApiError("wait", 20_000);
    if (password === "busy") throw new ApiError("busy");
    return typeof password === "string" && password !== "" && password !== "wrong";
  };

  /** Whether the code counts, which uses it up. place: where wrong ones are counted. others: whether all else was right. */
  const takesCode = (account: Kept, place: string, code: string, others = true) => {
    twoFactor.begin(place, code);
    const spend = twoFactor.find(account.id, code);
    if (!spend || !others) {
      twoFactor.wrong(place, code);
      return false;
    }
    spend();
    twoFactor.finished(place);
    if (codeKind(code) === "recovery") activity.add(account, { kind: "recoveryCodeUsed" });
    return true;
  };
  const inSession = (account: Kept) => `session ${account.id}`;
  /** Whether that answers a question for the password. */
  const proves = (account: Kept, { password, code }: Typed) => {
    const right = isRightPassword(password);
    return twoFactor.isOn(account.id) ? takesCode(account, inSession(account), code ?? "", right) : right;
  };

  const tell = ({ account: id, onEvent }: { account: string; onEvent: (event: ServerEvent) => void }, event: ServerEvent) => {
    const account = accounts.find((a) => a.id === id);
    const visible = account && eventFor(account, event);
    if (visible) onEvent(visible);
  };
  const send = (event: ServerEvent) => {
    // Every change of an account comes through here.
    if (event.type === "accounts") endLostLinks();
    streams.forEach((stream) => tell(stream, event));
    changed();
  };
  const tellAccount = (account: string, event: ServerEvent) => {
    for (const stream of streams) if (stream.account === account) tell(stream, event);
  };
  const passwordIsOwn = (id: string, own: boolean) => {
    const mine = signedIn()?.id === id;
    accounts = accounts.map((a) => (a.id === id ? { ...a, ownPassword: own } : a));
    if (mine) typedAgain(saved().typedAt);
    tellAccount(id, { type: "password", own });
    if (!own) closeStreams(id);
    send({ type: "accounts" });
  };
  /** The session of this browser is over, and its live data with it. */
  const closeStreams = (account?: string) => {
    for (const stream of streams) if (stream.account === account) streams.delete(stream);
  };
  const endSessions = (account: string) => {
    sessions.endOthers(account);
    for (const stream of streams) {
      if (stream.account !== account) continue;
      for (const { id } of servers) tell(stream, { type: "removed", serverId: id });
      tell(stream, { type: "ended" });
      streams.delete(stream);
    }
  };

  const someone = (account: Kept | null) => {
    if (!account) throw new ApiError("signedOut");
    return account;
  };
  const me = () => someone(withOwnPassword());
  const own = () => me().id;
  /** A form that was opened for someone else than who is signed in now. */
  const needSame = (account: Kept, id: string) => {
    if (account.id !== id) throw new ApiError("otherAccount");
    return account;
  };
  /** What a question says to a wrong password. The last one ends the session. */
  const wrongPassword = (account: Kept) => {
    activity.add(account, { kind: "passwordWrong" });
    if (++wrongOnes < LAST_WRONG) return null;
    wrongOnes = 0;
    activity.add(account, { kind: "triedTooOften" });
    saveSession("");
    tellAccount(account.id, { type: "ended" });
    closeStreams(account.id);
    throw new ApiError("signedOut");
  };
  /** Names end up in commands, files and the log. As a name, @a would be everyone. */
  const realName = (name: unknown) => {
    if (!isPlayerName(name)) throw new Error("Not a player name");
  };
  /** Someone to kick or ban: also a name the server gave, as long as it is safe in a command. */
  const realTarget = (id: string, name: string) => {
    if (!isServerName(name) || players.info(get(id), name, true)?.name !== name) realName(name);
  };
  const realPassword = (password: string, name: string) => {
    if (!isPassword(password, name)) throw new ApiError("invalid");
    if (password === "password123") throw new ApiError("tooCommon");
  };
  const realAccount = (name: string, password: string) => {
    if (!isUserName(name)) throw new ApiError("invalid");
    realPassword(password, name);
  };
  const realServer = (values: NewServer, others: Server[]) => {
    const wrong = (["name", "type", "version", "memory"] as const).find((key) => !CHECKS[key](values[key]));
    if (wrong) throw new Error(`${wrong} is not valid`);
    if (!versionRow(values.type, values.version)?.offered) throw new Error("version is not valid");
    if (nameProblem(values.name, others)) throw new Error("The name is empty, too long or taken");
  };
  /** What runs or is saved stays allowed, also once it is not offered any more. */
  const realChange = (id: string, general: SettingsChanges["general"] = {}) => {
    if (general.type === undefined && general.version === undefined) return;
    const saved = settingsOf(id).general;
    const { type, version } = { ...saved, ...general };
    const known = [saved, get(id)].some((one) => one.type === type && one.version === version);
    if ((!known && !versionRow(type, version)?.offered) || versionChange(get(id).world, { type, version }) === "older") throw new Error("version is not valid");
  };
  const someoneElse = (id: string) => {
    const own = need("manage");
    if (own.id === id) throw new Error("Not your own account");
    const other = accounts.find((a) => a.id === id);
    if (!other) throw new Error("This account does not exist");
    if (other.id === owner) throw new Error("Not the owner's account");
    if (coOwners.has(id) && own.id !== owner) throw new Error("Not an owner's account");
    return { own, other };
  };
  const giveTo = (next: Kept, by: Kept) => {
    owner = next.id;
    coOwners.delete(next.id);
    coOwners.add(by.id);
    typedAgain(saved().typedAt);
    send({ type: "owner", id: owner });
    activity.add(by, { kind: "handedOver", account: next.name });
  };
  /** For the main owner and an account of someone else, after the time a call takes. */
  const asOwner = async (id: string) => {
    const before = own();
    await wait(400);
    const by = me();
    if (by.id !== before || by.id !== owner) throw new Error("Not allowed");
    return { by, other: someoneElse(id).other };
  };
  const isRole = (role: string) => ["admin", "moderator", "helper"].includes(role);
  const realRoles = (roles: Account["servers"]) => Object.fromEntries(Object.entries(roles).filter(([id, role]) => servers.some((s) => s.id === id) && isRole(role)));

  const get = (id: string) => {
    const server = servers.find((s) => s.id === id);
    if (!server) throw new Error(`No server called ${id}`);
    return server;
  };
  /** Its mods change only while nothing reads them. */
  const needStill = (id: string) => {
    const { name, state } = get(id);
    notRestoring(id);
    if ((state !== "offline" && state !== "crashed") || writing.has(id) || moves.has(id)) throw new Error(`${name} is not stopped`);
  };
  const change = (id: string, patch: Partial<Server>) => {
    const old = get(id);
    const server = { ...old, ...patch };
    server.mods = mods.of(server);
    server.icon = iconOf(id);
    server.onlineKnown = server.state !== "starting";
    if (["starting", "online"].includes(server.state)) server.world = { type: server.type, version: server.version };
    const interrupted = server.state !== "online" && server.countdown !== null;
    if (interrupted) {
      countdowns.end(id);
      server.countdown = null;
    }
    const cameOnline = server.state === "online" && old.state !== "online";
    const { nextTryAt, deed } = crashes.follow(old, server);
    server.nextTryAt = nextTryAt;
    if (server.state === "crashed" && old.state !== "crashed") crashedWith.set(id, server.memory.limit);
    players.follow(id, old.online, server.online);
    hours.follow(server);
    const rebanned = server.banned !== old.banned;
    const relinked = server.links !== old.links;
    servers = servers.map((s) => (s.id === id ? server : s));
    links.follow(server);
    for (const name of old.whitelist) if (!server.whitelist.some(same(name))) players.unlist(id, name);
    if (rebanned) {
      bans.watch(id);
      dropEnded(id, server.banned);
    }
    if (relinked) linkTimes.watch(id);
    send({ type: "server", server });
    // Who can join during maintenance is part of the settings.
    if (server.operators !== old.operators) send({ type: "settings", serverId: id });
    if (deed) activity.add("server", { kind: deed }, server);
    if (interrupted) schedules.interrupted(id);
    if (cameOnline) schedules.look(id);
  };
  const crashes = createCrashes(async (id) => {
    const due = get(id).nextTryAt;
    try {
      await writing.get(id);
      // Someone can have ended the wait meanwhile.
      if (get(id).nextTryAt === due) await boot(id);
    } catch {
      // It may be gone by now.
      if (servers.some((s) => s.id === id)) change(id, { nextTryAt: null });
    }
  });
  const bans = createEndTimers<Ban>({
    of: (id) => servers.find((s) => s.id === id)?.banned ?? [],
    end(id, over) {
      for (const { player } of over) players.lift(id, player, null);
      change(id, { banned: get(id).banned.filter((ban) => !over.includes(ban)) });
      for (const { player } of over) activity.add("server", { kind: "banEnded", player }, get(id));
    },
  });
  const showLinks = (id: string) => change(id, { links: linksOf(id) });
  const linkTimes = createEndTimers({ of: (id) => servers.find((s) => s.id === id)?.links ?? [], end: showLinks });
  /** Those of someone who may not make any there now, or whose password an admin set: the old one can be stolen. They stay ended. */
  const endLostLinks = () => {
    const ended = links.end(({ server, maker }) => {
      const account = accounts.find((a) => a.id === maker);
      return !account?.ownPassword || !can(account, server, "players");
    });
    new Set(ended.map(({ server }) => server)).forEach(showLinks);
  };
  const addLink = (id: string, by: Kept, plan: LinkPlan) => {
    const made = links.add(id, by, plan);
    showLinks(id);
    return made;
  };
  const running = (id: string) => {
    const { type, version, memory, maxPlayers } = get(id);
    return { general: { type, version, memory: memory.limit, cpu: cores.get(id) ?? null }, game: { ...readGame(gameOf(id).game), maxPlayers } };
  };
  const settingsOf = (id: string): ServerSettings => {
    const { name, accent, address, restartAfterCrash } = get(id);
    const runs = running(id);
    const later = waiting.get(id);
    return { general: { name, accent, address, restartAfterCrash, ...runs.general, ...later?.general }, game: { ...runs.game, ...later?.game }, rules: gameOf(id).rules, maintenance: maintenances.of(id).always, backups: { keep: keeps.get(id) ?? KEEP }, schedule: schedules.of(id), announce: countdowns.announce(id), ...pages.of(id), discord: discord.of(id) };
  };
  const takeWaiting = (id: string): Partial<Server> => {
    const { general: { cpu, memory: limit, ...rest } = {}, game: { maxPlayers = get(id).maxPlayers, ...game } = {} } = waiting.get(id) ?? {};
    waiting.delete(id);
    if (cpu !== undefined) cores.set(id, cpu);
    games.set(id, { ...gameOf(id), game: { ...gameOf(id).game, ...game } });
    return { ...rest, maxPlayers, ...(limit !== undefined && { memory: { ...get(id).memory, limit, saved: limit } }), restartNeeded: false };
  };
  const log = (id: string, ...lines: LogLine[]) => {
    get(id);
    logs.set(id, [...(logs.get(id) ?? []), ...lines].slice(-2000));
    send({ type: "log", serverId: id, lines });
  };

  /** Logged for `by`, unless it only joins what someone else began. */
  const move = (id: string, to: "online" | "offline", run: () => Promise<void>, by?: By): Promise<void> => {
    const current = moves.get(id);
    if (current) return current.to === to ? current.done : current.done.then(() => move(id, to, run, by));
    if (get(id).state === to) return Promise.resolve();
    const done = run()
      .then(() => by && activity.add(by, { kind: to === "online" ? "started" : "stopped" }, get(id)))
      .finally(() => moves.delete(id));
    // Its server can be gone before it is through, and not every caller waits.
    done.catch(() => {});
    moves.set(id, { to, done });
    return done;
  };

  const notRestoring = (id: string) => {
    if (get(id).restoring) throw new Error("A backup is being restored");
  };

  const boot = (id: string, by?: By) =>
    move(id, "online", async () => {
      // Only now: it can have waited for a stop.
      notRestoring(id);
      if (versionChange(get(id).world, settingsOf(id).general) === "older") throw new TooOldError();
      const taken = takeWaiting(id);
      const more = (taken.memory ?? get(id).memory).limit > (crashedWith.get(id) ?? Infinity);
      // That it ran out of memory stays when it starts again by itself, unless it has more now.
      change(id, { ...taken, ...((more || (by && by !== "server")) && { trouble: null }), state: "starting", since: Date.now() });
      const { type, version } = get(id);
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
      change(id, { state: "online", since: Date.now(), cpu: 22, map: versionRow(type, version)?.map ? mapOf(id) : null, memory: { ...memory, used: memory.limit * 0.35 } });
    }, by);

  const stop = async (id: string, by?: By) => {
    const { state, nextTryAt } = get(id);
    if (state !== "crashed") return halt(id, by);
    // How it ended stays, only the wait for the next try is over.
    if (nextTryAt === null) return;
    change(id, { nextTryAt: null });
    if (by) activity.add(by, { kind: "stopped" }, get(id));
  };
  const halt = (id: string, by?: By) =>
    move(id, "offline", async () => {
      change(id, { state: "stopping", since: Date.now(), trouble: null, map: null });
      log(id, line("Stopping the server"), line("Saving players"));
      await wait(STEP);
      log(id, line("Saving worlds"));
      await wait(STEP);
      log(id, line("All dimensions are saved"));
      const { memory = get(id).memory, ...rest } = takeWaiting(id);
      change(id, { ...rest, state: "offline", since: Date.now(), online: [], cpu: 0, memory: { ...memory, used: 0 } });
    }, by);

  // The world must not change while it is copied.
  const start = (id: string, by?: By) => writing.get(id)?.then(() => boot(id, by)) ?? boot(id, by);

  const writeBackup = async (id: string, automatic: boolean, by?: By) => {
    // One done move can be followed by a queued one.
    while (moves.has(id)) await moves.get(id)!.done;
    const { state } = get(id);
    const running = state === "online";
    if (running) await stop(id);
    await wait(STEP * 3);
    const { backups, world } = get(id);
    // Old ones go only now that the new one is there.
    change(id, { backups: backupsAfter(backup(Date.now(), backups[0]?.size ?? 0.6, automatic, world === "unknown" ? null : world), backups, keeps.get(id) ?? KEEP, fewer.delete(id)), restored: null });
    if (by) activity.add(by, { kind: "backupMade" }, get(id));
    if (running) void boot(id);
  };

  // A second press joins the backup that is being written.
  const backUp = (id: string, by?: By) => {
    notRestoring(id);
    let done = writing.get(id);
    if (!done) {
      schedules.cancelled(id);
      done = writeBackup(id, by === "schedule", by).finally(() => {
        writing.delete(id);
        // The dev tools can remove it meanwhile.
        if (servers.some((s) => s.id === id)) change(id, { backingUp: false });
      });
      writing.set(id, done);
      change(id, { backingUp: true });
    }
    return done;
  };

  /** Comes back once it has begun. */
  const restore = (id: string, { id: backupId, at, ran }: Backup, by: By, worked = true) => {
    const restoring = { id: backupId, at };
    const { world } = get(id);
    // Already now: what gets saved meanwhile is for the world that is put back.
    change(id, { restoring, world: ran ?? "unknown" });
    setTimeout(() => {
      // The dev tools can remove it meanwhile.
      if (servers.find((s) => s.id === id)?.restoring !== restoring) return;
      change(id, { restoring: null, restored: { of: at, worked }, ...(!worked && { world }) });
      activity.add(by, { kind: worked ? "backupRestored" : "restoreFailed", of: at }, get(id));
    }, STEP * 5);
  };

  const restarting = new Set<string>();
  const restart = async (id: string, by?: By) => {
    notRestoring(id);
    const first = !restarting.has(id);
    restarting.add(id);
    try {
      await stop(id);
      await start(id);
      if (first && by) activity.add(by, { kind: "restarted" }, get(id));
    } finally {
      if (first) restarting.delete(id);
    }
  };
  const run = (id: string, action: PlannedAction, by: By) => ({ restart, stop, backup: backUp })[action](id, by);

  const countdowns = createCountdowns({
    set: (id, countdown) => change(id, { countdown }),
    say: (id, text) => log(id, line(`[Server] ${text}`)),
  });
  const cancelPlan = (id: string) => {
    countdowns.cancel(get(id));
    schedules.cancelled(id);
  };

  const schedules = createSchedules(TIME_ZONE, {
    get,
    isWriting: (id) => writing.has(id),
    isRestoring: (id) => get(id).restoring !== null,
    count: (id, { action }, seconds) => countdowns.plan(get(id), action, seconds, "", () => run(id, action, "schedule")),
    act: (id, { action }) => void run(id, action, "schedule").catch(() => {}),
    setNext(id, nextJob) {
      if (JSON.stringify(nextJob) !== JSON.stringify(get(id).nextJob)) change(id, { nextJob });
    },
    skippedChanged: (id) => send({ type: "settings", serverId: id }),
  });

  const maintenances = createMaintenances(
    (id) => countdowns.announce(id).language,
    (id) => servers.find((s) => s.id === id)?.operators ?? [],
    () => accounts.flatMap(({ admin, minecraftName }) => (admin && minecraftName ? [minecraftName] : [])),
  );
  /** A name came or went: who can join is part of every server's settings. */
  const namesChanged = () => servers.forEach(({ id }) => send({ type: "settings", serverId: id }));

  /** The name where only an admin finds it: on an answer page, picked for maintenance, typed on the report page. */
  const keptOf = (id: string, name: string) => links.asked(id, name) ?? maintenances.of(id).players.find(same(name)) ?? get(id).reports?.find((report) => typedBy(report, name))?.by;
  /** The same for a page. An operator has one too, but forgetPlayer has nothing to do with them. */
  const shownOf = (id: string, name: string) => keptOf(id, name) ?? operatorOf(id, name);
  const operatorOf = (id: string, name: string) => get(id).operators.find(same(name));
  /** Whether forgetPlayer finds more than a running ban. */
  const isKept = (name: string) => players.has(name) || servers.some((server) => server.online.some((p) => same(name)(p.name)) || keptOf(server.id, name) !== undefined || Object.keys(withoutPlayer(server, { name, persons: [] })).length > 0);
  /** All that is kept about a player, on every server: something new with a name in it goes in here and into isKept, or for a field of Server into sampleForget.ts. A running ban, the activity log and an admin's own Minecraft name stay. False when there was nothing else. */
  const forgetPlayer = (name: string) => {
    if (!isKept(name)) return false;
    // Who asks under a name only counts when nobody is known behind it, on any server.
    const known = servers.flatMap(({ discordNames }) => discordNames.filter(({ player }) => same(name)(player)));
    const persons = (known.length ? known : servers.flatMap(({ requests }) => requests.filter((r) => same(name)(r.name)))).flatMap(({ discord }) => discord ?? []);
    for (const { id, banned, discordNames } of servers) if (banned.some((ban) => same(name)(ban.player))) stillOut.set(id, [...(stillOut.get(id) ?? []), ...discordNames.filter((known) => same(name)(known.player))]);
    for (const [token, { discord }] of invites) if (persons.includes(discord)) invites.delete(token);
    for (const times of declines.values()) for (const person of persons) times.delete(person);
    const picked = maintenances.forgetPlayer(name);
    const parts = servers.map((server) => [server.id, withoutPlayer(server, { name, persons })] as const).filter(([, patch]) => Object.keys(patch).length);
    players.forgetPlayer(name);
    links.forgetPlayer(name);
    // The pages hear of it only now that all of it is gone.
    for (const [id, patch] of parts) change(id, { ...patch, ...(patch.reports && { reports: reportsOf(id, patch.reports) }) });
    for (const serverId of picked) send({ type: "settings", serverId });
    return true;
  };

  const leave = (id: string, player: string, message: string) => {
    const { online } = get(id);
    const there = online.find((p) => same(player)(p.name));
    if (!there) return;
    log(id, line(message), line(`${there.name} left the game`));
    change(id, { online: online.filter((p) => p !== there) });
  };

  const op = (id: string, typed: string, on: boolean) => {
    if (!isPlayerName(typed)) return log(id, line("That player does not exist", "error"));
    const { operators } = get(id);
    const known = operators.find(same(typed));
    if (on === (known !== undefined)) return log(id, line(`Nothing changed. The player ${on ? "already is" : "is not"} an operator`, "error"));
    const player = known ?? players.info(get(id), typed, true)?.name ?? typed;
    log(id, line(`Made ${player} ${on ? "a" : "no longer a"} server operator`));
    change(id, { operators: on ? [...operators, player] : without(operators, player) });
  };

  const command = async (id: string, text: string) => {
    const server = get(id);
    if (server.state !== "online") throw new Error(`${server.name} is not running`);
    log(id, line(`> ${text}`, "info", "Console"));
    const [name, ...rest] = text.split(" ");
    if (name === "stop") void stop(id);
    else if (name === "list") log(id, line(`There are ${server.online.length} of a max of ${server.maxPlayers} players online: ${server.online.map((p) => p.name).join(", ")}`));
    else if (name === "say" && rest.length) log(id, line(`[Server] ${rest.join(" ")}`));
    else if ((name === "op" || name === "deop") && rest.length === 1) op(id, rest[0], name === "op");
    else if (name === "help") log(id, line("/deop <player>"), line("/help"), line("/list"), line("/op <player>"), line("/say <message>"), line("/stop"));
    else log(id, line("Unknown or incomplete command, see below for error", "error"), line(`${text}<--[HERE]`, "error"));
  };

  // A little life on running servers.
  const tick = () => {
    for (const server of servers) {
      const { id, state, memory, online, maxPlayers, cpu } = server;
      if (state !== "online") continue;
      const drift = (value: number, by: number, low: number, high: number) => Math.min(high, Math.max(low, value + (Math.random() - 0.5) * by));
      change(id, { cpu: drift(cpu, 12, 8, 92), memory: { ...memory, used: drift(memory.used, 0.2, memory.limit * 0.3, memory.limit * 0.92) } });
      const roll = Math.random();
      const away = maintenances.guests(server).filter((name) => !online.some((p) => same(name)(p.name)));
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
    const id = newServerId(name, (id) => folders.has(id));
    folders.add(id);
    const server: Server = {
      id,
      name: name.trim(),
      type,
      version,
      world: null,
      address: `${id}.example.org`,
      accent: null,
      icon: null,
      state: "offline",
      since: Date.now(),
      restartAfterCrash: true,
      nextTryAt: null,
      stopOnLowDisk: true,
      restartNeeded: false,
      trouble: null,
      maxPlayers: 20,
      memory: { used: 0, limit: memory, saved: memory },
      cpu: 0,
      online: [],
      onlineKnown: true,
      whitelist: [],
      discordNames: [],
      banned: [],
      operators: [],
      requests: [],
      links: [],
      joinNote: "optional",
      reports: null,
      discordBans: null,
      backups: [],
      backingUp: false,
      restoring: null,
      restored: null,
      map: null,
      countdown: null,
      maintenance: null,
      nextJob: null,
      commands: [],
      mods: mods.of({ id, type }),
    };
    servers = [...servers, server];
    hours.follow(server);
    send({ type: "server", server });
    return id;
  };

  const removed = (id: string) => {
    declines.delete(id);
    dropEnded(id, []);
    send({ type: "removed", serverId: id });
    // After the event, only those with a role hear it. A role must not wait for the next server with this id.
    accounts = accounts.map(({ servers: { [id]: _gone, ...roles }, ...rest }) => ({ ...rest, servers: roles }));
  };
  const removeServers = () => {
    const gone = servers;
    servers = [];
    logs.clear();
    for (const { id } of gone) {
      bans.forget(id);
      linkTimes.forget(id);
      links.forget(id);
      countdowns.forget(id);
      crashes.forget(id);
      schedules.forget(id);
      pages.forget(id);
      players.forget(id);
      hours.forget(id);
      discord.forget(id);
      maintenances.forget(id);
      mods.forget(id);
      removed(id);
    }
  };

  const withRole = (account: Kept): Account => (account.id === owner ? { ...account, admin: true, owner: true } : coOwners.has(account.id) ? { ...account, admin: true, coOwner: true } : account);
  const shown = (account: Kept): Account => (twoFactor.isOn(account.id) ? { ...withRole(account), twoFactor: true } : withRole(account));
  const enter = (account: Kept): SignedIn => ({ status: "signedIn", account: shown(account), confirmedFor: confirmedFor() });
  const signInAs = (account: Kept) => {
    // It replaces the session of whoever was signed in here, maybe still open in another tab.
    const replaced = signedIn()?.id;
    if (replaced) tellAccount(replaced, { type: "ended" });
    closeStreams(replaced);
    wrongOnes = 0;
    twoFactor.finished(inSession(account));
    saveSession(account.name);
    activity.add(account, { kind: "signIn" });
    return enter(account);
  };
  const readSession = (): Session => {
    if (savedName() === null) return { status: "setup" };
    const account = signedIn();
    return account ? enter(account) : { status: "signedOut" };
  };
  const needNoAdmin = () => {
    if (savedName() !== null) throw new ApiError("forbidden");
  };
  const needSetup = () => {
    needNoAdmin();
    setup.need();
  };

  const api: Api = {
    session: async () => readSession(),
    async signIn(name, password) {
      const before = savedName();
      await wait(400);
      if (savedName() !== before) throw new Error("Another session started");
      // Before the setup there is no account.
      const account = before !== null && isRightPassword(password) ? accountFor(name) : null;
      // Never the typed name: people type their password there by mistake.
      if (!account) {
        if (before !== null) activity.add(named(name) ?? "unknown", { kind: "signInFailed" });
        return null;
      }
      return twoFactor.isOn(account.id) ? twoFactor.openTicket(account.id) : signInAs(account);
    },
    async signInCode(code) {
      const waited = () => {
        const id = twoFactor.ticketOf();
        const account = accounts.find((a) => a.id === id);
        if (!account) throw new ApiError("expired");
        return account;
      };
      waited();
      await wait(400);
      const account = waited();
      if (!takesCode(account, account.id, code)) {
        twoFactor.wrongTicket();
        return { status: "wrong", clockOff: twoFactor.clockOff() };
      }
      twoFactor.useTicket();
      return signInAs(account);
    },
    async confirmPassword(id, typed) {
      needSame(me(), id);
      await wait(400);
      const account = needSame(me(), id);
      if (!proves(account, typed)) return wrongPassword(account);
      typedAgain();
      return confirmedFor();
    },
    async signOut() {
      // It would count as set up.
      if (savedName() === null) return;
      const account = signedIn();
      saveSession("");
      closeStreams(account?.id);
      if (account) activity.add(account, { kind: "signOut" });
    },
    sessions: async () => sessions.of(own(), signedInAt()),
    async endSession(id) {
      const account = me();
      const { browser, system } = sessions.end(account.id, id);
      tellAccount(account.id, { type: "sessions" });
      activity.add(account, { kind: "sessionEnded", browser, system });
    },
    async endOtherSessions() {
      const account = me();
      const some = sessions.endOthers(account.id);
      tellAccount(account.id, { type: "sessions" });
      if (some) activity.add(account, { kind: "otherSessionsEnded" });
    },
    async changePassword(id, current, next) {
      needSame(someone(signedIn()), id);
      await wait(400);
      const account = needSame(someone(signedIn()), id);
      realPassword(next, account.name);
      if (!proves(account, current)) return wrongPassword(account);
      if (next === current.password) throw new SamePasswordError();
      sessions.endOthers(account.id);
      twoFactor.endTicket(account.id);
      if (!account.ownPassword) passwordIsOwn(account.id, true);
      typedAgain();
      tellAccount(account.id, { type: "sessions" });
      activity.add(account, { kind: "passwordChanged" });
      return confirmedFor();
    },
    async setMinecraftName(name) {
      if (name !== null) realName(name);
      const before = need("manage").id;
      await wait(400);
      const by = need("manage");
      if (by.id !== before) throw new Error("Another session started");
      if (name === "Nobody") throw new ApiError("noSuchPlayer");
      if (name === "MojangDown") throw new ApiError("mojangDown");
      if (name !== null && accounts.some(({ id, minecraftName }) => id !== by.id && minecraftName && same(name)(minecraftName))) return false;
      if ((by.minecraftName ?? null) === name) return true;
      accounts = accounts.map((a) => (a.id === by.id ? { ...a, minecraftName: name ?? undefined } : a));
      typedAgain(saved().typedAt);
      tellAccount(by.id, { type: "minecraftName", name });
      namesChanged();
      activity.add(by, name === null ? { kind: "minecraftNameRemoved" } : { kind: "minecraftNameSet", player: name });
      return true;
    },
    async setupAccess() {
      needNoAdmin();
      return setup.access();
    },
    async sendSetupCode(code) {
      await wait(400);
      needNoAdmin();
      return setup.send(code);
    },
    async setupInfo(): Promise<SetupInfo> {
      if (savedName() === null) setup.need();
      else needAny();
      return {
        hostMemory: HOST_MEMORY,
        serverMemory: Math.floor(HOST_MEMORY - OWN_MEMORY),
        hostCores: HOST_CORES,
        timeZone: TIME_ZONE,
        types: SERVER_TYPES,
        versions: offeredVersions(),
      };
    },
    async finishSetup(values) {
      needSetup();
      await wait(600);
      needSetup();
      const token = values.discordToken;
      realAccount(values.user, values.password);
      realServer(values.server, []);
      if (token && !isBotToken(token)) throw new Error("Not a bot token");
      if (values.eula !== true) throw new Error("Minecraft's terms are not accepted");
      // The dev tools open the setup with servers there.
      removeServers();
      await Promise.allSettled([...writing.values(), ...[...moves.values()].map((m) => m.done)]);
      needSetup();
      setup.forget();
      folders.clear();
      cores.clear();
      waiting.clear();
      games.clear();
      keeps.clear();
      fewer.clear();
      activity.clear();
      allowed = ALL_ON;
      discord.clear();
      const first = addServer(values.server);
      schedules.save(first, [{ id: "j1", ...DAILY_BACKUP }]);
      const admin: Kept = { id: `a${nextAccount++}`, name: values.user, admin: true, servers: {}, ownPassword: true };
      accounts = [admin];
      owner = admin.id;
      saveSession(admin.name);
      activity.add(admin, { kind: "setUp" });
      if (token) {
        discord.setToken(token);
        activity.add(admin, { kind: "discordTokenSet" });
      }
      activity.add(admin, { kind: "serverAdded" }, get(first));
      return enter(admin);
    },
    async accounts() {
      need("manage");
      return accounts.map(shown);
    },
    async activity(filter, before) {
      need("manage");
      return activity.page(filter, before);
    },
    async addAccount({ name, password, admin, servers: roles }) {
      await wait(400);
      const by = need("manage");
      realAccount(name, password);
      if (named(name)) throw new ApiError("taken");
      needPassword();
      const added = { id: `a${nextAccount++}`, name, admin, servers: realRoles(roles), ownPassword: false };
      accounts = [...accounts, added];
      send({ type: "accounts" });
      activity.add(by, accountAdded(name, added));
    },
    async changeAccount(id, { password, admin, servers: roles = {} }) {
      await wait(400);
      const { own, other } = someoneElse(id);
      if (Object.values(roles).some((role) => role !== null && !isRole(role))) throw new ApiError("invalid");
      if (coOwners.has(id) && admin === false) throw new Error("The owner role goes first");
      if (password !== undefined) realPassword(password, other.name);
      // Roles on servers that are gone do not count.
      const given = Object.entries(roles).filter(([server, role]) => servers.some((s) => s.id === server) && roleOn(other.servers, server) !== role);
      const after = { admin: admin ?? other.admin, servers: Object.fromEntries(Object.entries({ ...other.servers, ...Object.fromEntries(given) }).filter((one): one is [string, Role] => one[1] !== null)) };
      const parts = changedParts(other, after, password !== undefined);
      // An admin's roles count again once that right is gone.
      if (other.admin && after.admin && given.length) parts.unshift("servers");
      if (!parts.length) return;
      if (password !== undefined || other.admin || after.admin || given.some(([server, role]) => isRaise(roleOn(other.servers, server), role))) needPassword();
      const changed = { ...other, ...after, ownPassword: password === undefined && other.ownPassword, ...(!after.admin && { minecraftName: undefined }) };
      endSessions(id);
      if (password !== undefined) twoFactor.endTicket(id);
      accounts = accounts.map((a) => (a.id === id ? changed : a));
      send({ type: "accounts" });
      if (other.minecraftName && !after.admin) namesChanged();
      activity.add(own, accountChanged(other.name, parts, shown(changed)));
    },
    async removeAccount(id) {
      await wait(400);
      const { own, other } = someoneElse(id);
      if (other.admin) needPassword();
      endSessions(id);
      removedNames.add(other.name.toLowerCase());
      accounts = accounts.filter((a) => a.id !== id);
      send({ type: "accounts" });
      if (other.minecraftName) namesChanged();
      activity.add(own, { kind: "accountRemoved", account: other.name });
    },
    async handOver(id, typed) {
      const { by, other } = await asOwner(id);
      if (!other.admin) throw new Error("Only an admin can become the owner");
      // Before the password: the owner sees it in the list anyway, and nobody else gets here.
      if (!other.ownPassword) throw new NotOwnPasswordError();
      if (!proves(by, typed)) return wrongPassword(by);
      typedAgain();
      giveTo(other, by);
      return confirmedFor();
    },
    async giveOwner(id, typed) {
      const { by, other } = await asOwner(id);
      if (!other.admin) throw new Error("Only an admin can become an owner");
      if (!other.ownPassword) throw new NotOwnPasswordError();
      if (!proves(by, typed)) return wrongPassword(by);
      typedAgain();
      if (coOwners.has(id)) return confirmedFor();
      endSessions(id);
      coOwners.add(id);
      send({ type: "accounts" });
      activity.add(by, { kind: "ownerGiven", account: other.name });
      return confirmedFor();
    },
    async takeOwner(id, typed) {
      const { by, other } = await asOwner(id);
      if (!proves(by, typed)) return wrongPassword(by);
      typedAgain();
      if (!coOwners.has(id)) return confirmedFor();
      endSessions(id);
      coOwners.delete(id);
      send({ type: "accounts" });
      activity.add(by, { kind: "ownerTaken", account: other.name });
      return confirmedFor();
    },
    async giveUpOwner(id, typed) {
      const mine = () => {
        const account = me();
        if (!coOwners.has(account.id)) throw new ApiError("forbidden");
        return needSame(account, id);
      };
      mine();
      await wait(400);
      const by = mine();
      if (!proves(by, typed)) return wrongPassword(by);
      sessions.endOthers(by.id);
      coOwners.delete(by.id);
      // Saves the role too.
      typedAgain();
      tellAccount(by.id, { type: "sessions" });
      send({ type: "accounts" });
      activity.add(by, { kind: "ownerGivenUp", account: by.name });
      return confirmedFor();
    },
    async calls() {
      need("manage");
      return { ...allowed };
    },
    async saveCalls(changes) {
      await wait(150);
      const by = need("manage");
      for (const call of CALLS) {
        const on = changes[call];
        if (on === undefined || on === allowed[call]) continue;
        allowed = { ...allowed, [call]: on };
        send({ type: "calls" });
        if (call === "skins") send({ type: "skins", on });
        activity.add(by, { kind: "callSwitched", call, on });
      }
      return { ...allowed };
    },
    async discord() {
      return botFor(needAny(), discord.read());
    },
    async setDiscordToken(token) {
      await wait(400);
      const by = needMainOwner();
      if (!isBotToken(token)) throw new ApiError("invalid");
      const replaces = discord.read() !== null;
      if (replaces) needPassword();
      discord.setToken(token);
      activity.add(by, { kind: replaces ? "discordTokenReplaced" : "discordTokenSet" });
    },
    async removeDiscordToken() {
      await wait(400);
      const by = needMainOwner();
      if (!discord.read()) throw new ApiError("unknown");
      needPassword();
      discord.removeToken();
      activity.add(by, { kind: "discordTokenRemoved" });
    },
    face: () => null,
    connect(onEvent) {
      const account = signedIn();
      if (!account) return () => {};
      if (!account.ownPassword) {
        onEvent({ type: "password", own: false });
        return () => {};
      }
      const stream = { account: account.id, onEvent };
      streams.add(stream);
      for (const server of servers) {
        tell(stream, { type: "server", server });
        tell(stream, { type: "log", serverId: server.id, lines: logs.get(server.id) ?? [] });
      }
      tell(stream, { type: "owner", id: owner });
      tell(stream, { type: "skins", on: allowed.skins });
      if (ownCopy) tell(stream, { type: "ownCopy", problem: ownCopy });
      tell(stream, { type: "password", own: account.ownPassword });
      tell(stream, { type: "minecraftName", name: account.minecraftName ?? null });
      tell(stream, { type: "ready" });
      const timer = setInterval(tick, 2500);
      return () => {
        clearInterval(timer);
        streams.delete(stream);
      };
    },
    async addServer(values) {
      need("manage");
      await wait(600);
      const by = need("manage");
      realServer(values, servers);
      activity.add(by, { kind: "serverAdded" }, get(addServer(values)));
    },
    async removeServer(id) {
      const by = need("manage");
      const server = get(id);
      if (server.state !== "offline" && server.state !== "crashed") throw new ApiError("running");
      if (writing.has(id) || server.restoring) throw new ApiError("busy");
      needPassword();
      servers = servers.filter((s) => s.id !== id);
      logs.delete(id);
      bans.forget(id);
      linkTimes.forget(id);
      links.forget(id);
      countdowns.forget(id);
      crashes.forget(id);
      schedules.forget(id);
      pages.forget(id);
      players.forget(id);
      hours.forget(id);
      discord.forget(id);
      maintenances.forget(id);
      mods.forget(id);
      removed(id);
      activity.add(by, { kind: "serverRemoved" }, server);
    },
    async start(id) {
      await start(id, need("manage", id));
    },
    async stop(id) {
      await stop(id, need("manage", id));
    },
    async restart(id) {
      await restart(id, need("manage", id));
    },
    async plan(id, action, inSeconds, message) {
      const by = need("manage", id);
      countdowns.plan(get(id), action, inSeconds, message, () => run(id, action, by));
      activity.add(by, { kind: "countdownPlanned", action, seconds: inSeconds }, get(id));
    },
    async cancelPlan(id) {
      const by = need("manage", id);
      const { countdown } = get(id);
      cancelPlan(id);
      activity.add(by, { kind: "countdownCancelled", action: countdown!.action }, get(id));
    },
    async announce(id) {
      need("manage", id);
      return countdowns.announce(get(id).id);
    },
    async setRestartAfterCrash(id, on) {
      const by = need("manage", id);
      const was = get(id).restartAfterCrash;
      change(id, { restartAfterCrash: on });
      send({ type: "settings", serverId: id });
      if (was !== on) activity.add(by, { kind: "crashRestart", on }, get(id));
    },
    async maintenance(id) {
      need("manage", id);
      return maintenances.of(get(id).id);
    },
    async startMaintenance(id, changes, kick) {
      const by = need("manage", id);
      const first = !get(id).maintenance;
      if (changes.players?.includes("Nobody")) throw new ApiError("noSuchPlayer", 0, "Nobody");
      const changed = maintenances.save(id, changes);
      if (first) change(id, { maintenance: { since: Date.now(), always: maintenances.of(id).always } });
      const out = kick ? maintenances.strangers(get(id)) : [];
      for (const player of out) leave(id, player, `Kicked ${player}: ${maintenances.text(id)}`);
      if (first || changed || out.length) activity.add(by, { kind: first ? "maintenanceOn" : "maintenanceChanged", kicked: out.length }, get(id));
    },
    async endMaintenance(id) {
      const by = need("manage", id);
      if (!get(id).maintenance) return;
      change(id, { maintenance: null });
      activity.add(by, { kind: "maintenanceOff" }, get(id));
    },
    async settings(id) {
      need("manage", id);
      return settingsOf(id);
    },
    async saveSettings(id, changes) {
      const { general = {}, game = {}, rules = {}, maintenance = {}, backups = {}, schedule = {}, announce = {}, join, status, map, report, discord: wanted } = changes;
      const before = pages.files(id);
      await wait(400);
      const by = need("manage", id);
      if (!maySave(by, id, changes) || (wanted?.guild !== undefined && !mayTie(by, id, wanted.guild, discord.of(id).guild)) || (wanted?.ban !== undefined && !mayBanThere(by, id, wanted.ban, discord.of(id).ban))) throw new Error("Not allowed");
      const { state, restartAfterCrash: was } = get(id);
      const stopped = ["offline", "crashed"].includes(state);
      const wrong = Object.entries({ general, game, rules, maintenance, backups, schedule }).flatMap(([section, fields]) => Object.keys(fields).filter((key) => !isRight(section, key, fields[key as keyof typeof fields])));
      if (wrong.length) throw new Error(`${wrong[0]} is not valid`);
      realChange(id, general);
      const checked = pages.check(id, { join, status, map, report });
      const tied = wanted && discord.check(id, wanted);
      const texts = checkAnnounce({ ...countdowns.announce(id), ...announce });
      const { name, accent, address, restartAfterCrash, ...rest } = general;
      const problem = name === undefined ? undefined : nameProblem(name, servers.filter((s) => s.id !== id));
      if (problem) throw problem === "servers.nameTaken" ? new ApiError("taken") : new Error("The name is empty or too long");
      const { keep } = settingsOf(id).backups;
      if ((backups.keep !== undefined && backups.keep < keep) || (schedule.jobs && plansBackups(schedule.jobs, schedules.of(id).jobs))) needPassword();
      const now = { ...(name !== undefined && { name: name.trim() }), ...(accent !== undefined && { accent }), ...(address !== undefined && { address }), ...(restartAfterCrash !== undefined && { restartAfterCrash }) };
      // Newer versions have these as world rules, which wait for nothing.
      const { version } = get(id);
      const atOnce = Object.fromEntries(UNTIL_RULES.filter((key) => game[key] !== undefined && ruleTime(key, version, version) === "now").map((key) => [key, game[key]]));
      games.set(id, { game: { ...gameOf(id).game, ...atOnce }, rules: { ...gameOf(id).rules, ...rules } });
      // Back at what runs is nothing to wait for.
      const runs = running(id);
      const held = waiting.get(id);
      const later = { general: differing({ ...held?.general, ...rest }, runs.general), game: differing({ ...held?.game, ...game }, runs.game) };
      waiting.set(id, later);
      if (backups.keep !== undefined && backups.keep < keep) fewer.add(id);
      // Chosen back before any backup ran.
      if (backups.keep !== undefined && backups.keep > keep && get(id).backups.length <= backups.keep + 1) fewer.delete(id);
      if (backups.keep !== undefined) keeps.set(id, backups.keep);
      countdowns.saveAnnounce(id, texts);
      maintenances.saveAlways(id, maintenance);
      const { maintenance: mode } = get(id);
      pages.save(id, checked, before);
      // A link belongs to someone in the Discord server it came from.
      if (tied && tied.guild !== discord.of(id).guild) for (const [token, invite] of invites) if (invite.server === id) invites.delete(token);
      if (tied) discord.save(id, tied);
      change(id, { ...now, memory: { ...get(id).memory, saved: later.general.memory ?? runs.general.memory }, ...(checked.join && { links: linksOf(id), joinNote: checked.join.note }), ...(checked.report && { reports: reportsOf(id) }), ...(mode && { maintenance: { ...mode, always: maintenances.of(id).always } }), ...(stopped ? takeWaiting(id) : { restartNeeded: Object.keys({ ...later.general, ...later.game }).length > 0 }) });
      // Last: a job can begin at once, with what was saved here.
      if (schedule.jobs) schedules.save(id, schedule.jobs);
      send({ type: "settings", serverId: id });
      // That switch has its own entry, wherever it was pressed.
      const tabs = SAVED_ON.filter(({ sections }) => sections.some((section) => Object.keys(changes[section] ?? {}).some((key) => key !== "restartAfterCrash"))).map(({ label }) => label);
      if (tabs.length) activity.add(by, { kind: "settingsSaved", tabs }, get(id));
      if (restartAfterCrash !== undefined && restartAfterCrash !== was) activity.add(by, { kind: "crashRestart", on: restartAfterCrash }, get(id));
      return settingsOf(id);
    },
    async command(id, text) {
      const by = need("manage", id);
      const problem = lineProblem(text);
      if (problem) throw new Error(`Not sent: ${problem}`);
      await command(id, text);
      activity.add(by, { kind: "command", text }, get(id));
    },
    async saveCommand(id, values) {
      const by = need("manage", id);
      const { commands } = get(id);
      const problem = commandProblem(commands, values);
      if (problem) throw new Error(`Not saved: ${problem}`);
      const old = commands.find((c) => c.id === values.id);
      const saved = { id: old?.id ?? `c${++lastCommand}`, name: values.name.trim(), command: tidyCommand(values.command) };
      if (old?.name === saved.name && old.command === saved.command) return;
      change(id, { commands: old ? commands.map((c) => (c === old ? saved : c)) : [...commands, saved] });
      activity.add(by, { kind: old ? "commandChanged" : "commandSaved", name: saved.name }, get(id));
    },
    async removeCommand(id, commandId) {
      const by = need("manage", id);
      const { commands } = get(id);
      const gone = commands.find((c) => c.id === commandId);
      if (!gone) return;
      change(id, { commands: commands.filter((c) => c !== gone) });
      activity.add(by, { kind: "commandRemoved", name: gone.name }, get(id));
    },
    async player(id, name) {
      const account = need("answer", id);
      const overall = can(account, undefined, "manage");
      const kept = overall ? shownOf(id, name) : can(account, id, "manage") ? operatorOf(id, name) : undefined;
      const info = players.info(get(id), name, can(account, id, "players"), kept);
      return info && { ...info, ...(overall && !isKept(name) && { onlyBan: true }) };
    },
    async forgetPlayer(name) {
      const by = need("manage");
      if (!isKept(name) && !servers.some(({ banned }) => banned.some((ban) => same(name)(ban.player)))) throw new ApiError("unknown");
      const there = servers.find(({ online }) => online.some((p) => same(name)(p.name)));
      if (there) throw new Error(`They are playing on ${there.name}`);
      needPassword();
      if (forgetPlayer(name)) activity.add(by, { kind: "playerForgotten" });
    },
    async playHours(id) {
      need("players", id);
      return { timeZone: TIME_ZONE, hours: hours.of(id, players.sessions(get(id))) };
    },
    async kick(id, name, reason) {
      const by = need("players", id);
      const { state, online } = get(id);
      const player = online.find((p) => same(name)(p.name))?.name;
      if (state !== "online" || player === undefined) throw new ApiError("offline");
      realTarget(id, player);
      // No line breaks or control characters fit in a command.
      const why = plain(reason, MAX_REASON);
      players.mark(id, player, "kick", by.name, why);
      leave(id, player, `Kicked ${player}: ${why || "Kicked by an operator"}`);
      activity.add(by, { kind: "kicked", player, reason: why }, get(id));
    },
    async ban(id, player, reason, lasts = null, inDiscord = null) {
      const by = need("players", id);
      realTarget(id, player);
      if (!isBanTime(lasts)) throw new Error("Not a length for a ban");
      const why = plain(reason, MAX_REASON);
      const is = (ban: Ban) => same(player)(ban.player);
      const old = get(id).banned.find(is);
      const fresh = !old || old.until !== null || lasts !== null;
      const until = lasts === null ? null : Date.now() + lasts;
      if (old && fresh) players.lift(id, player, by.name);
      if (fresh) players.mark(id, player, "ban", by.name, why, until);
      leave(id, player, `Banned ${player}: ${why || "Banned by an operator"}`);
      const { banned: before, whitelist, requests, discordNames } = get(id);
      const named = discordNames.find((known) => same(player)(known.player))?.discord;
      const right = inDiscord && named === inDiscord.name && get(id).discordBans === inDiscord.server;
      if (right) askedIn.set(`${id}/${player}`, discord.of(id).guild);
      // One that is done stays, whatever is asked now.
      const there = inDiscord && old?.discord !== "done" ? (right ? "waiting" : "failed") : old?.discord;
      const entry: Ban = { ...(fresh ? { player, until, reason: why } : old), ...(there && { discord: there }) };
      const banned = [entry, ...before.filter((ban) => !is(ban))];
      // One with an end leaves the whitelist alone, or they could not join after it either.
      change(id, { banned, requests: requests.filter((r) => !isShutOut({ ...behind(get(id)), banned }, r.name, r.discord)), ...(until === null && { whitelist: without(whitelist, player) }) });
      if (right) banInDiscord(id);
      if (fresh || right) activity.add(by, { kind: "banned", player, reason: why, ...(lasts !== null && { lasts }), ...(right && { discord: true }) }, get(id));
    },
    async unban(id, name) {
      const by = need("players", id);
      const { banned } = get(id);
      // Only the stored name goes on from here, never the typed one.
      const player = banned.find((ban) => same(name)(ban.player))?.player;
      if (player === undefined) return;
      players.lift(id, player, by.name);
      change(id, { banned: banned.filter((ban) => !same(player)(ban.player)) });
      activity.add(by, { kind: "unbanned", player }, get(id));
    },
    async allow(id, player) {
      const by = need("players", id);
      realName(player);
      const server = get(id);
      const first = !server.whitelist.some(same(player));
      if (first && isShutOut(behind(server), player)) throw new ApiError("banned");
      if (first) players.list(id, player, by.name);
      change(id, listed(server, player));
      if (first) activity.add(by, { kind: "listed", player }, get(id));
    },
    async disallow(id, name) {
      const by = need("players", id);
      const { whitelist } = get(id);
      const player = whitelist.find(same(name));
      if (player === undefined) return;
      change(id, { whitelist: without(whitelist, player) });
      activity.add(by, { kind: "unlisted", player }, get(id));
    },
    async deop(id, name) {
      const by = need("manage", id);
      const { name: called, state, operators } = get(id);
      // Only the stored name goes on from here, never the typed one.
      const player = operators.find(same(name));
      if (player === undefined) return;
      notRestoring(id);
      if (state === "starting" || state === "stopping") throw new Error(`${called} is ${state}`);
      if (state === "online") {
        // It comes from the server's own file, and @a would be everyone.
        if (!isServerName(player)) throw new Error("Not a player name");
        log(id, line(`Made ${player} no longer a server operator`));
      }
      change(id, { operators: without(operators, player) });
      activity.add(by, { kind: "deopped", player }, get(id));
    },
    async uploadMod(id, file, how) {
      const { id: began } = need("manage", id);
      const { type } = get(id);
      const may = () => {
        const by = need("manage", id);
        if (by.id !== began || get(id).type !== type) throw new Error("The account or the type changed meanwhile");
        needStill(id);
        return { by, old: mods.room(get(id), file, how.replace === true) };
      };
      may();
      needPassword();
      await mods.send(file.size, how, may);
      const { by, old } = may();
      mods.put(get(id), file, old);
      change(id, {});
      activity.add(by, { kind: old ? "modReplaced" : "modUploaded", file: file.name }, get(id));
    },
    async switchMod(id, name, on) {
      const by = need("manage", id);
      needStill(id);
      if (typeof on !== "boolean") throw new Error("On or off");
      if (!mods.turn(get(id), name, on)) return;
      change(id, {});
      activity.add(by, { kind: "modSwitched", file: name, on }, get(id));
    },
    async removeMod(id, name) {
      const by = need("manage", id);
      needStill(id);
      mods.theirs(get(id), name);
      needPassword();
      mods.remove(get(id), name);
      change(id, {});
      activity.add(by, { kind: "modRemoved", file: name }, get(id));
    },
    async createBackup(id) {
      await backUp(id, need("manage", id));
    },
    async restoreBackup(id, backupId) {
      const by = need("manage", id);
      const { name, state, backups } = get(id);
      const wanted = backups.find((b) => b.id === backupId);
      if (!wanted) throw new Error("This backup is gone");
      notRestoring(id);
      if ((state !== "offline" && state !== "crashed") || writing.has(id) || moves.has(id)) throw new Error(`${name} is not stopped`);
      needPassword();
      restore(id, wanted, by);
    },
    async deleteBackup(id, backupId) {
      const by = need("manage", id);
      const { backups } = get(id);
      notRestoring(id);
      needPassword();
      const gone = backups.find((b) => b.id === backupId);
      change(id, { backups: backups.filter((b) => b !== gone) });
      if (gone) activity.add(by, { kind: "backupDeleted", of: gone.at }, get(id));
    },
    async backupLink(id, backupId) {
      const by = need("manage", id);
      const wanted = get(id).backups.find((b) => b.id === backupId);
      if (!wanted) throw new Error("This backup is gone");
      needPassword();
      activity.add(by, { kind: "backupDownloaded", of: wanted.at }, get(id));
      return "data:text/plain,This is sample data. The real backend serves the backup here.";
    },
    async answerRequest(id, requestId, accept) {
      const by = need("answer", id);
      const server = get(id);
      const request = server.requests.find((r) => r.id === requestId);
      const changes = answered(server, requestId, accept);
      if (!request || !changes) throw new ApiError("gone");
      if (accept && isShutOut(behind(server), request.name, request.discord)) throw new ApiError("banned");
      if (accept && !server.whitelist.some(same(request.name))) players.list(id, request.name, by.name);
      if (!accept && request.discord !== null) declines.set(id, (declines.get(id) ?? new Map()).set(request.discord, Date.now()));
      change(id, changes);
      activity.add(by, { kind: accept ? "accepted" : "declined", player: request.name }, get(id));
    },
    async closeReport(id, reportId) {
      const by = need("players", id);
      const open = get(id).reports ?? [];
      const report = open.find((r) => r.id === reportId);
      if (!report) throw new Error("This report was closed already");
      change(id, { reports: reportsOf(id, open.filter((r) => r !== report)) });
      activity.add(by, { kind: "reportClosed", player: report.player }, get(id));
    },
    async makeLink(id, plan) {
      const before = need("players", id).id;
      await wait(400);
      const by = need("players", id);
      if (by.id !== before) throw new Error("Another session started");
      if (!isLinkPlan(plan)) throw new Error("Not a link that can be made");
      if (usableLinks(id).length >= MAX_LINKS) throw new Error("Too many links are open");
      const made = addLink(id, by, plan);
      activity.add(by, { kind: "linkMade", direct: plan.direct, uses: plan.uses, lasts: plan.lasts }, get(id));
      return { id: made.id, address: `${location.origin}/join/${made.token}` };
    },
    async endLink(id, linkId) {
      const by = need("players", id);
      if (!usableLinks(id).some((link) => link.id === linkId)) return;
      const [gone] = links.end((link) => link.server === id && link.id === linkId);
      showLinks(id);
      activity.add(by, { kind: "linkEnded", account: gone.by }, get(id));
    },
    async uploadBackground(id, page, file) {
      need("manage", id);
      await wait(600);
      return pages.upload(id, page, file, () => void (need("manage", id) && get(id)));
    },
    async status(id) {
      const server = servers.find((s) => s.id === id);
      const { status, map, report } = pages.of(id);
      return server && status.public ? publicStatus(server, status, map, takesRequests(discord.read(), discord.of(id)), report.public, () => hours.uptime(id)) : null;
    },
    async map(id) {
      const server = servers.find((s) => s.id === id);
      const page = pages.of(id).map;
      const account = signedIn();
      const member = account?.ownPassword === true && can(account, id, "answer");
      if (!server || !(member || page.public)) return null;
      return { name: server.name, accent: server.accent, icon: server.icon, map: member ? server.map : strangersMap(server, page) };
    },
    async reportPage(id) {
      const server = servers.find((s) => s.id === id);
      return server && pages.of(id).report.public ? { name: server.name, accent: server.accent, icon: server.icon } : null;
    },
    async report(id, { by, player, text }) {
      realName(by);
      realName(player);
      if (!isReportText(text)) throw new Error("Not a text for a report");
      await wait(500);
      const server = servers.find((s) => s.id === id);
      if (!server || !pages.of(id).report.public) return "gone";
      const now = Date.now();
      pageReports = pageReports.filter((at) => at > now - HOUR);
      if (pageReports.length >= PAGE_REPORTS_AN_HOUR || countFrom(server.reports, "page") >= MAX_PAGE_REPORTS) return "later";
      pageReports.push(now);
      change(id, { reports: [{ id: `p${++lastReport}`, from: "page", player, discord: null, by, at: now, text }, ...(server.reports ?? [])] });
      return "sent";
    },
    async invite(token) {
      await wait(300);
      return readInvite(token);
    },
    async requestJoin(token, name, note) {
      realName(name);
      if (typeof note !== "string") throw new Error("A note is text");
      await wait(500);
      const invite = readInvite(token);
      if (invite.status !== "open") return invite.status;
      const needs = invite.page.note;
      const written = needs === "off" ? "" : tidyNote(note);
      if (needs === "required" && !written) return "note";
      const link = links.find(token);
      const id = link?.server ?? invites.get(token)!.server;
      const server = get(id);
      if (isShutOut(behind(server), name, invite.discord)) return "refused";
      if (server.whitelist.some(same(name))) return "listed";
      if (name === "Nobody") throw new ApiError("noSuchPlayer");
      if (name === "MojangDown") return "later";
      if (link?.direct) {
        const answer = links.use(token, name);
        players.list(id, name, link.by, true);
        change(id, { ...listed(server, name), links: linksOf(id) });
        activity.add("server", { kind: "joinedByLink", player: name, account: link.by }, get(id));
        return { answer };
      }
      const request = { id: `r${++lastRequest}`, name, discord: invite.discord, at: Date.now(), note: written || undefined };
      const requests = withRequest(server.requests, request);
      if (requests.length > MAX_REQUESTS) return "later";
      if (link) {
        const answer = links.use(token, name, request.id);
        change(id, { requests, links: linksOf(id) });
        return { answer };
      }
      invites.get(token)!.used = true;
      change(id, { requests });
      return "sent";
    },
    async joinAnswer(token) {
      await wait(300);
      return links.answer(token, (id) => servers.find((s) => s.id === id), joinPage);
    },
  };

  // The first accounts start as they were, but the session knows better whose password it is.
  const { name: last, ownPassword } = saved();
  if (last) accounts = accounts.map((a) => (same(last)(a.name) ? { ...a, ownPassword } : a));

  const hands = {
    /** Each time another reason, then it works again. */
    failCopy() {
      if (!ownCopy) activity.add("server", { kind: "ownCopyFailed" });
      ownCopy = COPY_PROBLEMS[ownCopy ? COPY_PROBLEMS.indexOf(ownCopy) + 1 : 0] ?? null;
      send({ type: "ownCopy", problem: ownCopy });
    },
    servers: () => servers,
    session: readSession,
    saveSession,
    setup,
    /** As if the 10 minutes were over. */
    expirePassword: () => typedAgain(0),
    /** Turns two-factor on or off for whoever is signed in. */
    switchTwoFactor() {
      const { id } = someone(signedIn());
      twoFactor.set(id, !twoFactor.isOn(id));
      typedAgain(saved().typedAt);
      send({ type: "accounts" });
    },
    /** finja typed the right password. The code may take this long, and a wrong one says how far the clock is off. */
    waitForCode(lasts?: number, clockOff?: number) {
      twoFactor.set(CO_OWNER, true);
      saveSession("");
      return twoFactor.openTicket(CO_OWNER, lasts, clockOff);
    },
    /** As if this account signed in on another device. */
    addSession() {
      const account = someone(signedIn()).id;
      sessions.add(account);
      tellAccount(account, { type: "sessions" });
    },
    /** As if this session was ended on another device. */
    endSession() {
      const account = someone(signedIn()).id;
      saveSession("");
      tellAccount(account, { type: "ended" });
      closeStreams(account);
    },
    /** As if someone else signed in in another tab, and this page did not hear it yet. */
    swapPerson() {
      const now = signedIn()?.id;
      const next = accounts.find((a) => a.ownPassword && a.id !== now);
      if (next) saveSession(next.name);
    },
    /** As if the owner handed over to another admin on another device. */
    moveOwner() {
      const others = accounts.filter((a) => a.admin && a.id !== owner);
      const next = others.find((a) => a.ownPassword) ?? others[0];
      if (next) giveTo(next, accounts.find((a) => a.id === owner)!);
    },
    /** As if lotte changed the password, and the next time as if an admin set a new one. */
    swapPassword() {
      const lotte = named("lotte");
      if (lotte) passwordIsOwn(lotte.id, !lotte.ownPassword);
    },
    /** Puts one of the first accounts back as it was, and the first owner too when it was about them. */
    restoreAccount(name: string) {
      const first = people().find((a) => a.id === OWNER)!.name;
      const names = name === first || named(name)?.id === owner ? [first, name] : [name];
      names.forEach((one) => removedNames.delete(one));
      accounts = [...accounts.filter((a) => !names.some((one) => same(one)(a.name))), ...people().filter((a) => names.includes(a.name))];
      if (names.includes(first)) {
        if (owner === CO_OWNER) coOwners.add(owner);
        owner = OWNER;
      }
      for (const { id, name } of accounts) if (names.includes(name)) {
        coOwners[id === CO_OWNER ? "add" : "delete"](id);
        twoFactor.set(id, id === CO_OWNER);
      }
      oneNameEach(names);
      endLostLinks();
      saveSession(name);
    },
    invites,
    /** As if the owner made it. Its token. */
    makeLink: (id: string, plan: LinkPlan) => addLink(id, accounts.find((a) => a.id === owner)!, plan).token,
    /** Someone called name used a link of the owner, then the team answered. The token of their page. */
    askByLink(id: string, name: string, accept?: boolean) {
      const { token } = addLink(id, accounts.find((a) => a.id === owner)!, USUAL_LINK);
      const request = { id: `r${++lastRequest}`, name, discord: null, at: Date.now() };
      const answer = links.use(token, name, request.id);
      change(id, { requests: withRequest(get(id).requests, request), links: linksOf(id) });
      if (accept !== undefined) change(id, answered(get(id), request.id, accept)!);
      return answer;
    },
    useLink(token: string) {
      const { server } = links.find(token)!;
      links.use(token, "Waldkauz");
      showLinks(server);
    },
    allowLinks(id: string, on: boolean) {
      pages.save(id, { join: { ...joinPage(id), links: on } }, pages.files(id));
      showLinks(id);
    },
    askNote(id: string, note: JoinNote) {
      pages.save(id, { join: { ...joinPage(id), note } }, pages.files(id));
      change(id, { joinNote: note });
    },
    /** As if someone else ended the newest one. */
    endLink(id: string) {
      const [newest] = links.of(id);
      links.end((link) => link.server === id && link.id === newest?.id);
      showLinks(id);
    },
    change,
    log,
    leave,
    guests: maintenances.guests,
    /** Turns it on or off, as the switch does. */
    maintain: (id: string) => change(id, { maintenance: get(id).maintenance ? null : { since: Date.now(), always: maintenances.of(id).always } }),
    /** A crashed one comes back by itself. */
    start: (id: string) => start(id, get(id).state === "crashed" ? "server" : undefined),
    useUpTries: crashes.useUp,
    backUp: (id: string) => backUp(id),
    /** The newest backup, as if the owner did it. */
    failRestore: (id: string) => restore(id, get(id).backups[0], accounts.find((a) => a.id === owner)!, false),
    /** As if the owner did it elsewhere. */
    forgetPlayer(name: string) {
      if (forgetPlayer(name)) activity.add(accounts.find((a) => a.id === owner)!, { kind: "playerForgotten" });
    },
    /** As if someone else did it. */
    act: (name: string, deed: Deed, id?: string) => activity.add(named(name) ?? { id: name, name }, deed, id === undefined ? undefined : get(id)),
    addServer,
    removeServers,
    plan: (id: string, action: PlannedAction, seconds: number, message = "") => countdowns.plan(get(id), action, seconds, message, () => run(id, action, "schedule")),
    cancelPlan,
    hurry: schedules.hurry,
    breakUpload: mods.breakNext,
    fillMods(id: string) {
      mods.fill(get(id));
      change(id, {});
    },
    /** A whitelist page as if an admin had saved it, with the background it has. */
    showJoinPage(id: string, form: JoinPage["look"]["form"], page: Omit<JoinPage, "look" | "links" | "waitHours">) {
      const { links, waitHours, look: { background } } = joinPage(id);
      pages.save(id, { join: { ...page, links, waitHours, look: { background, form } } }, pages.files(id));
      change(id, { joinNote: page.note });
    },
    showBot: discord.show,
    toggleBotPublic: discord.togglePublic,
    toggleBotAddress: discord.toggleAddress,
    allowReports: discord.allowReports,
    allowDiscordBans: discord.allowBans,
    allowRoles: discord.allowRoles,
    stepRole(id: string) {
      discord.stepRole(id);
      send({ type: "settings", serverId: id });
    },
    hasChannel: discord.hasChannel,
    loseChannel: discord.loseChannel,
    setPages(id: string, values: Partial<Pages>) {
      pages.save(id, values, pages.files(id));
      change(id, { reports: reportsOf(id) });
    },
    /** Nobody hears from this sample again. */
    end() {
      streams.clear();
      discord.end();
      banning.forEach(clearTimeout);
      for (const { id } of servers) {
        bans.forget(id);
        linkTimes.forget(id);
        countdowns.end(id);
        crashes.forget(id);
        schedules.forget(id);
        pages.forget(id);
      }
    },
  };
  const lastWeek = nextRun(SKIPPED, Date.now() - 7 * DAY, TIME_ZONE);
  for (const [id, jobs] of firstJobs()) schedules.save(id, jobs, [{ job: SKIPPED.id, at: lastWeek, why: "countdown" }]);

  for (const { id } of servers) {
    bans.watch(id);
    linkTimes.watch(id);
  }

  // The Minecraft name of one of the first accounts outlasts a reload too.
  const { name: here, access, nameless } = saved();
  const mine = here ? named(here) : undefined;
  if (mine?.admin && (access.minecraftName || nameless)) {
    accounts = accounts.map((a) => (a === mine ? { ...a, minecraftName: access.minecraftName } : a));
    oneNameEach([mine.name]);
  }

  return { api, hands };
}

export const createSampleApi = (): Api => createSample().api;
