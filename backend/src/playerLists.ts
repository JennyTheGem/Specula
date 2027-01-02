import { createHash } from "node:crypto";
import { MAX_ENTRIES, textOf, type serverFiles } from "./serverFiles.ts";

/** Minecraft's own whitelist.json, banned-players.json and ops.json, by id, and usercache.json. What the game does with a strange entry was looked up in 1.21.11. */

const WHITELIST = "whitelist.json";
const BANS = "banned-players.json";
const OPERATORS = "ops.json";
/** 10,000 bans with long reasons. */
const MAX_LIST = 5_000_000;

/** uuid always has dashes and small letters. The game itself ignores an id without dashes, until this writes it. name can be any text: check it with isServerName before it goes into a command. */
export type Whitelisted = { uuid: string; name: string };
/**
 * created and expires are ms since 1970 in whole seconds, as the game keeps them, so the same moment is the same number in every time zone.
 * created is null when the file has no readable one, the game then takes the time of each start. expires is null for a ban without an end. reason is null when there is none.
 */
export type Banned = Whitelisted & { created: number | null; source: string; expires: number | null; reason: string | null };
/** level: from 0 to 4, what they may do. entry: all there is of them in the file, which belongs to the game. */
export type Operator = Whitelisted & { level: number; entry: object };
/**
 * "missing" and "broken" are never an empty list: write nothing back that was made from one.
 * leftOut: entries without a name or an id, the game ignores them too. mark: compare it with whitelistMark, bansMark or operatorsMark.
 */
export type PlayerList<T> = { state: "read"; entries: T[]; leftOut: number; mark: string } | { state: "missing" | "broken"; mark: string };

type Files = ReturnType<typeof serverFiles>;
/** null: the whole file is broken. undefined: the game ignores this entry too. */
type Parsed<T> = T | null | undefined;

const uuidOf = (text: string) =>
  /^([\da-f]{8})-?([\da-f]{4})-?([\da-f]{4})-?([\da-f]{4})-?([\da-f]{12})$/i.exec(text)?.slice(1).join("-").toLowerCase();

/** SQLite keeps no half of a character, so a text with one would look new each time. */
const whole = (text: string) => text.replace(/\p{Cs}/gu, "\ufffd");

function playerOf(entry: object): Parsed<Whitelisted> {
  if (!Object.hasOwn(entry, "uuid") || !Object.hasOwn(entry, "name")) return undefined;
  const { uuid: id, name } = entry as Record<string, unknown>;
  if (typeof id !== "string" || typeof name !== "string") return null;
  const uuid = uuidOf(id);
  // With four dashes Java also takes shorter parts, such as 1-1-1-1-1, so it can count in the game.
  return uuid ? { uuid, name: whole(name) } : id.split("-").length > 4 ? null : undefined;
}

const DATE = /^((?:19|[2-9]\d)\d\d-\d\d-\d\d) (\d\d(?::\d\d){2}) ([+-](?:[01]\d|2[0-3]))([0-5]\d)$/;
/** Java reads much more than it writes, such as 2027-1-1 1:2:3E0 CET, but never without two colons and a blank before the zone. */
const MAYBE_DATE = /^[^:]*:[^:]*:[^:]*\S\s/;

const FIRST = Date.UTC(1900, 0);
const LAST = Date.UTC(9999, 11, 31, 23, 59, 59);

/** null: none for the game either, such as "forever", or one that timeText could not write again. NaN: the game may see one that we do not. */
function timeOf(text: string | undefined) {
  if (text === undefined || !MAYBE_DATE.test(text)) return null;
  const parts = DATE.exec(text);
  const time = parts ? Date.parse(`${parts[1]}T${parts[2]}${parts[3]}:${parts[4]}`) : NaN;
  return time < FIRST || time > LAST ? null : time;
}
function timeText(time: number) {
  const text = `${new Date(time).toISOString().slice(0, 19).replace("T", " ")} +0000`;
  if (timeOf(text) !== time) throw new RangeError("Not a time in whole seconds that the game can read.");
  return text;
}

function banOf(entry: object): Parsed<Banned> {
  const player = playerOf(entry);
  if (!player) return player;
  const texts = ["created", "source", "expires", "reason"].map((key) => (Object.hasOwn(entry, key) ? (entry as Record<string, string>)[key] : undefined));
  // Also null, the game stops at it.
  if (texts.some((text) => text !== undefined && typeof text !== "string")) return null;
  const [created, source = "(Unknown)", expires, reason = null] = texts;
  const ban = { ...player, created: timeOf(created), source: whole(source), expires: timeOf(expires), reason: reason && whole(reason) };
  return Number.isNaN(ban.created) || Number.isNaN(ban.expires) ? null : ban;
}

function operatorOf(entry: object): Parsed<Operator> {
  const player = playerOf(entry);
  const level = Object.hasOwn(entry, "level") ? Number((entry as { level: unknown }).level) : 0;
  return player && { ...player, level, entry };
}

/** The last one of an id counts, as in the game. */
const byId = <T extends Whitelisted>(entries: T[]) => [...new Map(entries.map((entry) => [entry.uuid, entry])).values()];

async function readPlayers<T extends Whitelisted>(files: Files, name: string, parse: (entry: object) => Parsed<T>): Promise<PlayerList<T>> {
  let leftOut = 0;
  const noDashes: T[] = [];
  const { file, mark } = await files.readMarkedList(
    [name],
    (value) => {
      const entry = typeof value === "object" && value !== null && !Array.isArray(value) ? parse(value) : null;
      if (entry === undefined) leftOut++;
      if (!entry || (value as Whitelisted).uuid.length === entry.uuid.length) return entry;
      noDashes.push(entry);
    },
    MAX_LIST,
  );
  if (file.state !== "read") return { state: file.state === "missing" ? "missing" : "broken", mark };
  // The game ignores an id without dashes, so one with them counts, wherever it stands.
  return { state: "read", entries: byId([...noDashes, ...file.value]), leftOut, mark };
}

async function writePlayers(files: Files, name: string, entries: Whitelisted[], was?: string) {
  const all = byId(
    entries.map((entry) => {
      const uuid = uuidOf(entry.uuid);
      if (!uuid) throw new TypeError("Not the id of a player.");
      return { ...entry, uuid };
    }),
  );
  if (all.length > MAX_ENTRIES) throw new RangeError("Too many to be read again.");
  return files.write(name, JSON.stringify(all, null, 2), { max: MAX_LIST, was });
}

/** All of these throw a ServerFolderError when the server's folder is gone. */
export const readWhitelist = (files: Files): Promise<PlayerList<Whitelisted>> => readPlayers(files, WHITELIST, playerOf);
export const readBans = (files: Files): Promise<PlayerList<Banned>> => readPlayers(files, BANS, banOf);
export const readOperators = (files: Files): Promise<PlayerList<Operator>> => readPlayers(files, OPERATORS, operatorOf);

/**
 * Both write the whole list and give its mark. Give was, the mark of the list that this one was made from: when the game or another change was faster, nothing is written and it throws a ServerFolderError "changed". Then read again. Without was that change is lost.
 * They throw a TypeError or RangeError for what could not be read again, else what write of serverFiles throws. The old file stays then.
 */
export const writeWhitelist = (files: Files, entries: Whitelisted[], was?: string): Promise<string> =>
  writePlayers(files, WHITELIST, entries.map(({ uuid, name }) => ({ uuid, name })), was);
export const writeBans = async (files: Files, entries: Banned[], was?: string): Promise<string> =>
  writePlayers(
    files,
    BANS,
    entries.map(({ uuid, name, created, source, expires, reason }) => ({
      uuid,
      name,
      created: created === null ? undefined : timeText(created),
      source,
      expires: expires === null ? "forever" : timeText(expires),
      reason: reason ?? undefined,
    })),
    was,
  );

/** As the two above, with each entry as it was read. */
export const writeOperators = (files: Files, entries: Operator[], was: string): Promise<string> => files.write(OPERATORS, JSON.stringify(entries.map(({ entry }) => entry), null, 2), { max: MAX_LIST, was });

/** Whom the game takes for a name without asking Mojang: the id, by the name in small letters. It keeps each for a month. Empty when the file says nothing. */
export async function readKnownNames(files: Files, now: number): Promise<Map<string, string>> {
  const { file } = await files.readMarkedList(["usercache.json"], (value) => {
    const player = typeof value === "object" && value !== null ? playerOf(value) : null;
    const { expiresOn } = (value ?? {}) as { expiresOn?: unknown };
    const until = typeof expiresOn === "string" ? timeOf(expiresOn) : null;
    return !player || (until !== null && until <= now) ? undefined : player;
  });
  // The first one of a name counts.
  return new Map(file.state === "read" ? file.value.reverse().map(({ uuid, name }) => [name.toLowerCase(), uuid]) : []);
}

/** Puts a broken list beside itself before a new one takes its place, for whoever wants to look what was in it. False without a copy: nobody can read it, it is too long, or nobody else knows its bans and it has more than signs in it. */
export async function keepBroken(files: Files, others: boolean): Promise<boolean> {
  const { file } = await files.readMarked([BANS], MAX_LIST);
  if (file.state !== "read" || (!others && /[\da-z]/i.test(file.value.toString("latin1")))) return false;
  return files.write("banned-players.broken.json", file.value, { max: MAX_LIST }).then(
    () => true,
    () => false,
  );
}
const FIELDS = ["uuid", "name", "created", "source", "expires", "reason"];
/** Whether a list that is broken for readBans is fine for the game: too long for us, or with a date or an id that only Java reads. It stops at nothing where all fields are texts. */
export async function gameReadsBans(files: Files): Promise<boolean> {
  const { file } = await files.readMarked([BANS], MAX_LIST);
  if (file.state !== "read") return file.state === "unusable" && file.why === "size";
  try {
    const all: unknown = JSON.parse(textOf(file.value) ?? "");
    return Array.isArray(all) && all.every((entry: unknown) => typeof entry === "object" && entry !== null && !Array.isArray(entry) && FIELDS.every((key) => !Object.hasOwn(entry, key) || typeof (entry as Record<string, unknown>)[key] === "string"));
  } catch {
    return false;
  }
}

/** A cheap look: another mark than the one of the last read or write means that the file changed. */
export const whitelistMark = (files: Files): Promise<string> => files.mark([WHITELIST]);
export const bansMark = (files: Files): Promise<string> => files.mark([BANS]);
export const operatorsMark = (files: Files): Promise<string> => files.mark([OPERATORS]);
/** Cheaper than reading a long list, and it misses nothing. Null when nobody can read it. */
export async function bansHash(files: Files): Promise<string | null> {
  const { file } = await files.readMarked([BANS], MAX_LIST);
  return file.state === "read" ? createHash("sha256").update(file.value).digest("base64") : null;
}
