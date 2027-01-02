import { performance } from "node:perf_hooks";
import { createActivityLog, type ActivityLog } from "./activity.ts";
import { ADDRESS_NAMES, createLimits, createNames, LINK_NAMES, type Limits, type Names } from "./auth/limits.ts";
import { createPasswords, type Passwords, type ScryptSettings } from "./auth/passwords.ts";
import { createSessions, type Sessions } from "./auth/sessions.ts";
import { createBot, type Bot } from "./bot/bot.ts";
import { createBackups, type Backups } from "./backups.ts";
import { createBans, type Bans } from "./bans.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import { createDisk, type Disk } from "./disk.ts";
import { createSpace, type Space } from "./diskSpace.ts";
import { createServerControl, type ControlOptions, type ServerControl } from "./serverControl.ts";
import { createCookies, type Cookies } from "./http/cookies.ts";
import { createKicks, type Kicks } from "./kicks.ts";
import { createLive, type Live } from "./live.ts";
import { createMaintenance, type Maintenance } from "./maintenance.ts";
import { createMojang, noteNames, type Mojang } from "./mojang.ts";
import { createOperators, type Operators } from "./operators.ts";
import { createOutside, type Outside } from "./outside.ts";
import { createOwnCopies, type OwnCopies } from "./ownCopies.ts";
import { openSecretBox, type SecretBox } from "./secretBox.ts";
import { createSkins, type Skins } from "./skins.ts";
import { createServerLogs, type ServerLogs } from "./serverLog.ts";
import { createUsage } from "./usage.ts";
import { createWhitelist, type Whitelist } from "./whitelist.ts";

/** Now, in ms. */
export type Clock = () => number;

/** Everything the routes work with. Each part is given the others it needs, none reaches for a global. */
export type Parts = {
  config: Config;
  db: Db;
  /** The time of day, for what is stored. It can be set back. */
  clock: Clock;
  /** Only ever goes forward, for lengths of time in memory. */
  steady: Clock;
  cookies: Cookies;
  limits: Limits;
  /** The names people from Discord sent with the sign-up form. */
  names: Names;
  /** The names that came by each link of the team, and from each address by any of them. */
  linkNames: Names;
  addressNames: Names;
  passwords: Passwords;
  sessions: Sessions;
  secrets: SecretBox;
  /** How full the disk with all data is. */
  disk: Disk;
  /** The same for the pages, with the size of each server. */
  space: Space;
  log: ActivityLog;
  /** What the Minecraft servers write. */
  logs: ServerLogs;
  /** The open pages and what they hear. */
  live: Live;
  /** The Discord bot and what it has to do. */
  bot: Bot;
  /** Every call to another host goes through it. */
  outside: Outside;
  mojang: Mojang;
  /** The faces of players. */
  skins: Skins;
  /** The files in data/backups. */
  backups: Backups;
  /** Who may join each server. */
  whitelist: Whitelist;
  /** Who may not. */
  bans: Bans;
  /** Who may use every command in the game. */
  operators: Operators;
  /** The containers of the Minecraft servers. */
  control: ServerControl;
  /** Throws players out. */
  kicks: Kicks;
  /** The copies of Specula's own database. */
  ownCopies: OwnCopies;
  /** When only some may join. */
  maintenance: Maintenance;
};

/** Builds the parts. Tests give their own clocks, cheaper scrypt settings, a Docker helper or a whole part. Production gives only config and db. */
export function createParts({ scrypt, docker, ...given }: Pick<Parts, "config" | "db"> & Partial<Parts> & { scrypt?: ScryptSettings; docker?: ControlOptions }): Parts {
  const { config, db, clock = Date.now, steady = () => performance.now(), outside = createOutside() } = given;
  const disk = given.disk ?? createDisk(config.dataDir);
  const sessions = given.sessions ?? createSessions(db, clock, disk.failed);
  const secrets = given.secrets ?? openSecretBox(db, config.secretKey);
  const logs = given.logs ?? createServerLogs((serverId, lines) => live.send({ type: "log", serverId, lines }));
  const live: Live = given.live ?? createLive({ db, config, clock, sessions, logs, ownCopy: () => ownCopies.problem(), space: () => space.now(), usage: createUsage({ config, db, steady }, (event) => live.send(event), docker?.helper) });
  const space: Space = given.space ?? createSpace({ db, config, disk, send: live.send });
  const log = given.log ?? createActivityLog(db, clock, () => live.send({ type: "activity" }));
  const backups = given.backups ?? createBackups({ config, db, clock, sessions, live, log });
  const bot = given.bot ?? createBot({ db, config, sessions, secrets, clock });
  const skins = given.skins ?? createSkins({ db, config, clock, sessions, outside });
  const whitelist = given.whitelist ?? createWhitelist({ config, db, clock, steady, sessions, live, skins }, (id) => control.ownLine(id), docker);
  const mojang = noteNames(db, given.mojang ?? createMojang(outside, steady));
  const bans = given.bans ?? createBans({ config, db, clock, steady, sessions, live, log, skins, mojang, whitelist }, (id) => control.ownLine(id), docker);
  const operators = given.operators ?? createOperators({ config, db, clock, steady, sessions, live, skins, mojang }, (id) => control.ownLine(id), docker);
  const control: ServerControl = given.control ?? createServerControl({ config, db, clock, sessions, secrets, live, log, logs, bot, skins, whitelist, bans, operators, disk, joined: (id) => maintenance.joined(id) }, docker);
  const kicks = given.kicks ?? createKicks({ db, steady, sessions, log, control }, docker);
  const maintenance: Maintenance = given.maintenance ?? createMaintenance({ db, config, clock, steady, live, log, whitelist, kicks });
  const ownCopies: OwnCopies = given.ownCopies ?? createOwnCopies({ db, config, clock, sessions, live, log, disk });
  return {
    clock,
    steady,
    config,
    db,
    cookies: given.cookies ?? createCookies(config.https),
    limits: given.limits ?? createLimits(steady),
    names: given.names ?? createNames(steady),
    linkNames: given.linkNames ?? createNames(steady, LINK_NAMES),
    addressNames: given.addressNames ?? createNames(steady, ADDRESS_NAMES),
    passwords: given.passwords ?? createPasswords(scrypt),
    sessions,
    secrets,
    disk,
    space,
    log,
    logs,
    live,
    bot,
    outside,
    mojang,
    skins,
    backups,
    whitelist,
    bans,
    operators,
    control,
    kicks,
    maintenance,
    ownCopies,
  };
}
