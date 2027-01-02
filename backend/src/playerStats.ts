import type { Clock } from "./parts.ts";
import { mapOf, ServerFolderError, type serverFiles } from "./serverFiles.ts";

/** What Minecraft itself counts about a player on one server. playtime in ms, distance in whole blocks, all from 0 up. */
export type PlayerStats = { playtime: number; deaths: number; mobs: number; blocks: number; distance: number };
type Fact = keyof PlayerStats;

type Files = Pick<ReturnType<typeof serverFiles>, "readMap">;

/** As Specula keeps it. Offline players have version 3, so any version. */
const UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

/** Since 26.1, and before. A world that was updated can still have the old folder too, so the new one counts first. */
const FOLDERS = [
  ["world", "players", "stats"],
  ["world", "stats"],
];

/** Up to 1.12, everything in one object. */
const FLAT = new Map<string, Fact>([
  ["stat.playOneMinute", "playtime"],
  ["stat.deaths", "deaths"],
  ["stat.mobKills", "mobs"],
]);
const flatFact = (key: string) => FLAT.get(key) ?? (key.startsWith("stat.mineBlock.") ? "blocks" : key.endsWith("OneCm") ? "distance" : undefined);

/** Since 1.13, in groups under "stats". play_one_minute became play_time in 1.17, both are ticks. */
const CUSTOM = new Map<string, Fact>([
  ["minecraft:play_time", "playtime"],
  ["minecraft:play_one_minute", "playtime"],
  ["minecraft:deaths", "deaths"],
  ["minecraft:mob_kills", "mobs"],
]);
const GROUPS = new Map<string, (key: string) => Fact | undefined>([
  ["minecraft:custom", (key) => CUSTOM.get(key) ?? (key.endsWith("_one_cm") ? "distance" : undefined)],
  ["minecraft:mined", () => "blocks"],
]);

/** Minecraft counts no further. */
const MAX = 2_147_483_647;

async function read(files: Files, uuid: string): Promise<PlayerStats | null> {
  for (const folder of FOLDERS) {
    const sum: PlayerStats = { playtime: 0, deaths: 0, mobs: 0, blocks: 0, distance: 0 };
    let flat = false;
    let grouped = false;

    /** null rejects the whole file, undefined goes on. */
    const add = (fact: Fact | undefined, value: unknown) => {
      if (!fact) return undefined;
      if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > MAX) return null;
      // Two names for the same time, never added up.
      sum[fact] = fact === "playtime" ? Math.max(sum[fact], value as number) : sum[fact] + (value as number);
      return undefined;
    };
    const each = (data: unknown, entry: (value: unknown, key: string) => null | undefined) => (mapOf(data, entry) ? undefined : null);

    const file = await files.readMap([...folder, `${uuid}.json`], (value, key) => {
      if (key === "stats") {
        grouped = true;
        return each(value, (group, name) => {
          const factOf = GROUPS.get(name);
          return factOf && each(group, (count, inner) => add(factOf(inner), count));
        });
      }
      if (!key.startsWith("stat.")) return undefined;
      flat = true;
      return add(flatFact(key), value);
    });
    if (file.state === "missing") continue;
    // Neither shape, or both in one file: not from Minecraft.
    if (file.state !== "read" || flat === grouped) return null;
    return { ...sum, playtime: sum.playtime * 50, distance: Math.round(sum.distance / 100) };
  }
  return null;
}

/** Null without a usable file, also for an id that is none. Never throws for what a server put there. */
export async function readPlayerStats(files: Files, uuid: string): Promise<PlayerStats | null> {
  if (!UUID.test(uuid)) return null;
  return read(files, uuid).catch((error: unknown) => {
    if (error instanceof ServerFolderError) return null;
    throw error;
  });
}

/** So long an answer counts. The worst file takes a fifth of a second, and a page can be asked for again and again. */
export const STATS_LAST = 5000;

/** The same, where all who ask for the same player share one read. One file at a time for all servers: many bad ones at once would hold up everyone else. */
export function createPlayerStats(filesOf: (server: string) => Files, steady: Clock) {
  const kept = new Map<string, { until: number; stats: Promise<PlayerStats | null> }>();
  let before: Promise<unknown> = Promise.resolve();
  return (server: string, uuid: string): Promise<PlayerStats | null> => {
    for (const [key, { until }] of kept) if (until <= steady()) kept.delete(key);
    const key = `${server}/${uuid}`;
    const last = kept.get(key);
    if (last) return last.stats;
    const reading = { until: Infinity, stats: before.then(() => readPlayerStats(filesOf(server), uuid)) };
    before = reading.stats.catch(() => {});
    kept.set(key, reading);
    reading.stats.then(() => (reading.until = steady() + STATS_LAST), () => kept.delete(key));
    return reading.stats;
  };
}
