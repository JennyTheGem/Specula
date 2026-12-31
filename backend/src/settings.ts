import type { SettingsTab } from "../../shared/activity.ts";
import { checkJoinPage, DEFAULT_JOIN_PAGE, type JoinPage } from "../../shared/joinPage.ts";
import { checkServerDiscord, DEFAULT_SERVER_DISCORD, type ServerDiscord } from "../../shared/serverDiscord.ts";
import type { SeenBot } from "./bot/bot.ts";
import type { Db } from "./db.ts";
import { Refusal } from "./http/errors.ts";

type Section<Value> = {
  /** What counts until something is saved. Its keys are all there are. */
  first: Value;
  /** next as it would be saved, throws when something is wrong. With the same value twice it says whether that can be a saved one, bot is null then. */
  check(next: Value, before: Value, bot: SeenBot | null): Value;
  /** Where it is saved, for the activity log. */
  tab: SettingsTab;
};
const section = <Value extends object>(one: Section<Value>) => one;

/** Every section of a server's settings. A new one is one entry here. */
export const SECTIONS = {
  // Nothing can be uploaded yet.
  join: section<JoinPage>({ first: DEFAULT_JOIN_PAGE, check: (next) => checkJoinPage(next, []), tab: "pages" }),
  discord: section<ServerDiscord>({ first: DEFAULT_SERVER_DISCORD, check: checkServerDiscord, tab: "discord" }),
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
  if (!isObject(first) || !isObject(saved)) return fits(saved) ? saved : first;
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

/** Saves all of changes or throws the Refusal. Only inside sessions.change. Returns which sections had one. */
export function saveSettings(db: Db, server: string, changes: SettingsChanges, bot: SeenBot | null) {
  const before = readSettings(db, server);
  const save = db.prepare("INSERT INTO settings (server, section, value) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET value = excluded.value");
  const changed = ALL.filter(([name]) => Object.keys(changes[name] ?? {}).length > 0);
  for (const [name, { check }] of changed) {
    let next: object;
    try {
      next = check({ ...before[name], ...changes[name] }, before[name], bot);
    } catch {
      throw new Refusal("invalid");
    }
    save.run(server, name, JSON.stringify(next));
  }
  return changed.map(([name]) => name);
}
