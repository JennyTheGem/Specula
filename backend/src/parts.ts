import { performance } from "node:perf_hooks";
import { createActivityLog, type ActivityLog } from "./activity.ts";
import { createLimits, type Limits } from "./auth/limits.ts";
import { createPasswords, type Passwords, type ScryptSettings } from "./auth/passwords.ts";
import { createSessions, type Sessions } from "./auth/sessions.ts";
import { createBot, type Bot } from "./bot/bot.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import { createCookies, type Cookies } from "./http/cookies.ts";
import { createLive, type Live } from "./live.ts";
import { createMojang, type Mojang } from "./mojang.ts";
import { createOutside, type Outside } from "./outside.ts";
import { openSecretBox, type SecretBox } from "./secretBox.ts";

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
  passwords: Passwords;
  sessions: Sessions;
  secrets: SecretBox;
  log: ActivityLog;
  /** The open pages and what they hear. */
  live: Live;
  /** The Discord bot and what it has to do. */
  bot: Bot;
  /** Every call to another host goes through it. */
  outside: Outside;
  mojang: Mojang;
};

/** Builds the parts. Tests give their own clocks, cheaper scrypt settings or a whole part. Production gives only config and db. */
export function createParts({ scrypt, ...given }: Pick<Parts, "config" | "db"> & Partial<Parts> & { scrypt?: ScryptSettings }): Parts {
  const { config, db, clock = Date.now, steady = () => performance.now(), outside = createOutside() } = given;
  const sessions = given.sessions ?? createSessions(db, clock);
  const secrets = given.secrets ?? openSecretBox(db, config.secretKey);
  const live = given.live ?? createLive({ db, config, sessions });
  return {
    clock,
    steady,
    config,
    db,
    cookies: given.cookies ?? createCookies(config.https),
    limits: given.limits ?? createLimits(steady),
    passwords: given.passwords ?? createPasswords(scrypt),
    sessions,
    secrets,
    log: given.log ?? createActivityLog(db, clock, () => live.send({ type: "activity" })),
    live,
    bot: given.bot ?? createBot({ db, sessions, secrets, clock }),
    outside,
    mojang: given.mojang ?? createMojang(outside, steady),
  };
}
