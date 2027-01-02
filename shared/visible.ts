// What each account gets of a server and of the live data, for the backend and the sample.
import { can, managesAny, type Right } from "./access.ts";
import type { DiscordBot } from "./bot.ts";
import type { Account } from "./contract.ts";
import type { Server, ServerEvent } from "./server.ts";

/** all: everyone who sees the server. Else the right a field needs, and what stands there without it. */
type Fields = { [Key in keyof Server]-?: "all" | [needs: Exclude<Right, "answer">, without: Server[Key]] };

/** A new field needs its line. One that is not in here reaches nobody. */
const FIELDS: Fields = {
  id: "all",
  name: "all",
  type: "all",
  version: "all",
  world: ["manage", null],
  address: "all",
  accent: "all",
  icon: "all",
  state: "all",
  since: "all",
  trouble: "all",
  restartAfterCrash: "all",
  nextTryAt: "all",
  stopOnLowDisk: ["manage", true],
  restartNeeded: "all",
  maxPlayers: "all",
  memory: "all",
  cpu: "all",
  online: "all",
  onlineKnown: "all",
  whitelist: ["players", []],
  banned: ["players", []],
  operators: ["manage", []],
  requests: "all",
  links: ["players", []],
  joinNote: ["players", null],
  reports: ["players", null],
  discordBans: ["players", null],
  discordNames: ["players", []],
  backups: ["manage", []],
  backingUp: ["manage", false],
  restoring: ["manage", null],
  restored: ["manage", null],
  map: "all",
  countdown: "all",
  maintenance: "all",
  commands: ["manage", []],
  nextJob: ["manage", null],
  mods: ["manage", null],
};

/** The server as this account sees it, null when it does not exist for them. */
export function serverFor(account: Account, server: Server): Server | null {
  if (!can(account, server.id, "answer")) return null;
  const visible = Object.entries(FIELDS).map(([key, rule]) => [key, rule === "all" || can(account, server.id, rule[0]) ? server[key as keyof Server] : rule[1]]);
  return Object.fromEntries(visible) as Server;
}

/** all: every account it is sent to. managers: who manages any server. Else the right it needs, on its server when it is about one, for the whole install when not. */
const EVENTS: Record<ServerEvent["type"], "all" | "managers" | Right> = {
  server: "answer",
  log: "manage",
  removed: "answer",
  usage: "answer",
  settings: "manage",
  sessions: "all",
  activity: "manage",
  calls: "manage",
  skins: "all",
  // It has no content: what they get is up to botFor.
  discord: "managers",
  owner: "manage",
  ownCopy: "manage",
  disk: "manage",
  accounts: "manage",
  password: "all",
  minecraftName: "manage",
  ended: "all",
  ready: "all",
  lost: "all",
};

/** The event as this account gets it, null when it is not for them. */
export function eventFor(account: Account, event: ServerEvent): ServerEvent | null {
  const needs = Object.hasOwn(EVENTS, event.type) ? EVENTS[event.type] : null;
  if (needs === null) return null;
  if (event.type === "server") {
    const server = serverFor(account, event.server);
    return server && { type: "server", server };
  }
  if (needs === "managers") return managesAny(account) ? event : null;
  return needs === "all" || can(account, "serverId" in event ? event.serverId : undefined, needs) ? event : null;
}

/** The bot as this account sees it, null without a token or when they manage nothing. Who manages only some servers gets the Discord servers of those, and nothing there tells of other ones, nor whether strangers can add the bot. servers of each Guild has to be filled. */
export function botFor(account: Account, bot: DiscordBot | null): DiscordBot | null {
  if (!bot || !managesAny(account)) return null;
  if (can(account, undefined, "manage")) return bot;
  const { tokenSetAt, state, name, applicationId, hasAddress } = bot;
  // Field by field, so a new one reaches nobody by itself.
  const guilds = bot.guilds.flatMap(({ id, name, servers, mayBan, mayGiveRoles, channels, roles }) => {
    const theirs = servers.filter((server) => can(account, server, "manage"));
    return theirs.length ? [{ id, name, servers: theirs, mayBan, mayGiveRoles, channels, roles }] : [];
  });
  return { tokenSetAt, state, name, applicationId, isPublic: null, hasAddress, guilds };
}

/** Whether they may save this Discord server for a server that has `before` now. Only overall admins pick another one, who manages just the server keeps it or unties it. */
export const mayTie = (account: Account, serverId: string, guild: string | null, before: string | null) =>
  can(account, undefined, "manage") || (can(account, serverId, "manage") && (guild === null || guild === before));

/** Whether they may save this switch for bans in the whole Discord server (discord.ban) for a server that has `before` now. Several servers can share the Discord server, so only overall admins switch it on, who manages just the server keeps it or switches it off. */
export const mayBanThere = (account: Account, serverId: string, on: boolean, before: boolean) =>
  can(account, undefined, "manage") || (can(account, serverId, "manage") && (!on || before));
