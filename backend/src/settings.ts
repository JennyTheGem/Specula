import type { SettingsTab } from "../../shared/activity.ts";
import { DEFAULT_GAME, DEFAULT_RULES, isFixed, isFixedValue, isGameValue, type Game, type GameSettings, type WorldRules } from "../../shared/game.ts";
import { checkJoinPage, DEFAULT_JOIN_PAGE, type JoinPage } from "../../shared/joinPage.ts";
import type { AlwaysJoin } from "../../shared/server.ts";
import { checkServerDiscord, DEFAULT_SERVER_DISCORD, type ServerDiscord } from "../../shared/serverDiscord.ts";
import type { SeenBot } from "./bot/bot.ts";
import type { Db } from "./db.ts";
import { Refusal } from "./http/errors.ts";
import { hasPixels } from "./iconPixels.ts";
import type { StartsWith } from "./serverProperties.ts";

type Section<Value> = {
  /** What counts until something is saved. Its keys are all there are. */
  first: Value;
  /** changes on top of before as it would be saved, throws when something is wrong. With the same whole value twice it says whether that can be a saved one, bot is null then. */
  check(changes: Partial<Value>, before: Value, bot: SeenBot | null): Value;
  /** Where it is saved, for the activity log. */
  tab: SettingsTab;
  /** Fields that are only read: a call that names one is refused. */
  fixed?(key: string): boolean;
};
const section = <Value extends object>(one: Section<Value>) => one;

/** Throws for a field that isGameValue refuses, and for a world that would be another one. */
function checkGame<Name extends keyof Game>(name: Name, next: Game[Name], before: Game[Name]) {
  for (const [key, value] of Object.entries(next)) {
    const right = isFixed(key) ? isFixedValue(key, value) && value === before[key as keyof Game[Name]] : isGameValue(name, key, value);
    if (!right) throw new Error(`${key} is not valid`);
  }
}

/** Every section of a server's settings. A new one is one entry here. */
export const SECTIONS = {
  // Nothing can be uploaded yet.
  join: section<JoinPage>({ first: DEFAULT_JOIN_PAGE, check: (changes, before) => checkJoinPage({ ...before, ...changes }, []), tab: "pages" }),
  discord: section<ServerDiscord>({ first: DEFAULT_SERVER_DISCORD, check: checkServerDiscord, tab: "discord" }),
  game: section<GameSettings>({
    first: DEFAULT_GAME,
    check(changes, before) {
      const next = { ...before, ...changes };
      checkGame("game", next, before);
      // Once, when it comes in.
      if (next.icon !== null && next.icon !== before.icon && !hasPixels(next.icon)) throw new Error("icon is not valid");
      return next;
    },
    tab: "minecraft",
    fixed: isFixed,
  }),
  rules: section<WorldRules>({
    first: DEFAULT_RULES,
    check(changes, before) {
      const next = { ...before, ...changes };
      checkGame("rules", next, before);
      return next;
    },
    tab: "minecraft",
  }),
  maintenance: section<AlwaysJoin>({
    first: { operators: true, admins: true },
    check(changes, before) {
      const next = { ...before, ...changes };
      if (!Object.values(next).every((on) => typeof on === "boolean")) throw new Error("always is on or off");
      return next;
    },
    tab: "general",
  }),
};
type Name = keyof typeof SECTIONS;
export type Settings = { [Key in Name]: (typeof SECTIONS)[Key]["first"] };
/** Only the fields that change. */
export type SettingsChanges = { [Key in Name]?: Partial<Settings[Key]> };

/** The names and entries, without what ties each value to its own entry. */
const ALL = Object.entries(SECTIONS) as [Name, Section<object>][];

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Every part of saved that fits, and first for the rest: a row can be older than a part or broken. */
function fill(first: unknown, saved: unknown, fits: (value: unknown) => boolean): unknown {
  if (!isObject(first)) return fits(saved) ? saved : first;
  if (!isObject(saved)) return first;
  let value = first;
  for (const key of Object.keys(first)) {
    if (Object.hasOwn(saved, key)) value = { ...value, [key]: fill(first[key], saved[key], (part) => fits({ ...value, [key]: part })) };
  }
  return value;
}

function readSection({ first, check }: Section<object>, text: string | undefined) {
  if (text === undefined) return first;
  const fits = (value: unknown) => {
    try {
      check(value as object, value as object, null);
      return true;
    } catch {
      return false;
    }
  };
  let saved: unknown;
  try {
    saved = JSON.parse(text);
  } catch {
    return first;
  }
  const whole = fill(first, saved, fits) as object;
  // As it would be saved now: a rule for texts can be stricter than back then.
  return check(whole, whole, null);
}

/** What is saved for a server, every section with all its fields. */
export function readSettings(db: Db, server: string): Settings {
  const rows = new Map(db.prepare<[string], [string, string]>("SELECT section, value FROM settings WHERE server = ?").raw().all(server));
  return Object.fromEntries(ALL.map(([name, one]) => [name, readSection(one, rows.get(name))])) as Settings;
}

/** What a start and the world rules go by, as it is saved right now: for prepareStart as it is, for setWorldRules as `() => savedStart(db, id)`. */
export function savedStart(db: Db, server: string): StartsWith & Pick<Settings, "game" | "rules"> {
  const row = db.prepare<[string], { version: string; maintenance: number }>("SELECT version, EXISTS (SELECT 1 FROM maintenance WHERE server = servers.id AND since IS NOT NULL) AS maintenance FROM servers WHERE id = ? AND removedAt IS NULL").get(server);
  // The defaults would count for it.
  if (!row) throw new Error("This server is not there any more.");
  const { game, rules } = readSettings(db, server);
  // There are no own jars here yet.
  return { game, rules, version: row.version, ownJar: false, maintenance: row.maintenance === 1 };
}

/** Saves all of changes or throws the Refusal. Only inside sessions.change. Returns which sections had one. */
export function saveSettings(db: Db, server: string, changes: SettingsChanges, bot: SeenBot | null) {
  const before = readSettings(db, server);
  const save = db.prepare("INSERT INTO settings (server, section, value) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value");
  const changed = ALL.filter(([name]) => Object.keys(changes[name] ?? {}).length > 0);
  for (const [name, { check }] of changed) {
    let next: object;
    try {
      next = check(changes[name]!, before[name], bot);
    } catch {
      throw new Refusal("invalid");
    }
    save.run(server, name, JSON.stringify(next));
  }
  return changed.map(([name]) => name);
}
