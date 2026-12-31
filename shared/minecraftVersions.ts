import type { ServerType } from "./contract.ts";

export type Java = 8 | 17 | 21 | 25;
/** At Modrinth. The id is what gets downloaded. */
export type ModrinthFile = { version: string; id: string };
/** loader: the exact version or build of what the type adds, null for Vanilla. installer: only where that has a version of its own. offered: false once nobody can pick it any more. map: BlueMap, null when there is none for it. */
export type VersionLine = { loader: string | null; installer: string | null; offered: boolean; map: ModrinthFile | null; fabricApi: ModrinthFile | null };
export type VersionRow = VersionLine & { java: Java };

/** Older ones exist only for Forge and get no security fixes any more. */
export const FIRST_VERSION = "1.20.1";

// Everything below comes from `npm run -s minecraft-versions`, never by hand. A line stays for good: servers run on it. It only gets offered: false.
// What a server runs is saved with it, so a newer loader here counts only for new servers.

/** The image itzg/minecraft-server for each Java. */
export const IMAGES: Record<Java, { tag: string; digest: string }> = {
  8: { tag: "2026.12.2-java8", digest: "sha256:9d129ae55b782c725fc8ea7f263f6db21d58da4ca03dd2ad422a21829b8dfba9" },
  17: { tag: "2026.12.2-java17", digest: "sha256:b8515df3145c7dd3dc1528f25156c607a300410d0fd0618bda21b5408666971a" },
  21: { tag: "2026.12.2-java21", digest: "sha256:67c931d5ee771ac5f2fd62bf369948a04061d4451c4a7e682c14994b2f032f3e" },
  25: { tag: "2026.12.2-java25", digest: "sha256:1c0beee366897125d47c1de222c2da5f108eaadd371a29a6a6da3fab5718d956" },
};

/** The Java that Mojang names for each version. The map has to run on it too: from BlueMap 5.4 on that takes 21, so 1.20.1 and 1.20.4 stay on 5.3. */
export const MINECRAFT: Record<string, Java> = {
  "26.4.1": 25,
  "26.3": 25,
  "26.2": 25,
  "26.1.2": 25,
  "1.21.11": 21,
  "1.21.8": 21,
  "1.21.4": 21,
  "1.21.1": 21,
  "1.20.6": 21,
  "1.20.4": 17,
  "1.20.1": 17,
  "1.19.2": 17,
  "1.18.2": 17,
  "1.16.5": 8,
  "1.12.2": 8,
};

/** Newest first. */
export const TABLE: Record<ServerType, Record<string, VersionLine>> = {
  Fabric: {
    "26.4.1": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.31-fabric", id: "kqgYaLXz" }, fabricApi: { version: "0.170.1+26.4.1", id: "PBs6hru1" } },
    "26.3": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.30-fabric", id: "a0AceKdM" }, fabricApi: { version: "0.170.0+26.3", id: "uim1dISX" } },
    "26.2": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.30-fabric", id: "a0AceKdM" }, fabricApi: { version: "0.161.2+26.2", id: "DObWGuFb" } },
    "26.1.2": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.30-fabric", id: "a0AceKdM" }, fabricApi: { version: "0.155.5+26.1.2", id: "eWibLX0f" } },
    "1.21.11": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.16-fabric", id: "TROfpX7m" }, fabricApi: { version: "0.141.7+1.21.11", id: "aBAd8A8F" } },
    "1.21.8": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.11-fabric", id: "plVwynim" }, fabricApi: { version: "0.136.1+1.21.8", id: "g58ofrov" } },
    "1.21.4": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.7-fabric", id: "Dr2hvJBc" }, fabricApi: { version: "0.119.4+1.21.4", id: "p96k10UR" } },
    "1.21.1": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.7-fabric", id: "Dr2hvJBc" }, fabricApi: { version: "0.116.19+1.21.1", id: "xAFIszFy" } },
    "1.20.6": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.3-fabric-1.20.5", id: "sr3EYjbw" }, fabricApi: { version: "0.100.8+1.20.6", id: "ocg4hG3t" } },
    "1.20.4": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.3-fabric-1.20", id: "lHRktt6S" }, fabricApi: { version: "0.97.3+1.20.4", id: "BPX6fK06" } },
    "1.20.1": { loader: "0.20.1", installer: "2.0.1", offered: true, map: { version: "5.3-fabric-1.20", id: "lHRktt6S" }, fabricApi: { version: "0.92.13+1.20.1", id: "yrEIcolH" } },
  },
  Quilt: {
    "26.4.1": { loader: "0.30.2", installer: "0.15.1", offered: true, map: null, fabricApi: null },
    "26.3": { loader: "0.30.2", installer: "0.15.1", offered: true, map: null, fabricApi: null },
    "26.2": { loader: "0.30.2", installer: "0.15.1", offered: true, map: null, fabricApi: null },
    "26.1.2": { loader: "0.30.2", installer: "0.15.1", offered: true, map: null, fabricApi: null },
    "1.21.11": { loader: "0.30.2", installer: "0.15.1", offered: true, map: null, fabricApi: null },
    "1.21.8": { loader: "0.30.2", installer: "0.15.1", offered: true, map: null, fabricApi: null },
    "1.21.4": { loader: "0.30.2", installer: "0.15.1", offered: true, map: null, fabricApi: null },
    "1.21.1": { loader: "0.30.2", installer: "0.15.1", offered: true, map: null, fabricApi: null },
    "1.20.6": { loader: "0.30.2", installer: "0.15.1", offered: true, map: null, fabricApi: null },
    "1.20.4": { loader: "0.30.2", installer: "0.15.1", offered: true, map: null, fabricApi: null },
    "1.20.1": { loader: "0.30.2", installer: "0.15.1", offered: true, map: null, fabricApi: null },
  },
  NeoForge: {
    "26.3": { loader: "26.3.0.119", installer: null, offered: true, map: { version: "5.30-neoforge", id: "8fNadoqk" }, fabricApi: null },
    "26.2": { loader: "26.2.0.95", installer: null, offered: true, map: { version: "5.30-neoforge", id: "8fNadoqk" }, fabricApi: null },
    "26.1.2": { loader: "26.1.2.130", installer: null, offered: true, map: { version: "5.30-neoforge", id: "8fNadoqk" }, fabricApi: null },
    "1.21.11": { loader: "21.11.48", installer: null, offered: true, map: { version: "5.16-neoforge", id: "F7X1mGES" }, fabricApi: null },
    "1.21.8": { loader: "21.8.57", installer: null, offered: true, map: { version: "5.13-neoforge", id: "zhuKhuv9" }, fabricApi: null },
    "1.21.4": { loader: "21.4.161", installer: null, offered: true, map: { version: "5.7-neoforge", id: "8iJcPOHJ" }, fabricApi: null },
    "1.21.1": { loader: "21.1.269", installer: null, offered: true, map: { version: "5.7-neoforge", id: "8iJcPOHJ" }, fabricApi: null },
    "1.20.6": { loader: "20.6.144", installer: null, offered: true, map: null, fabricApi: null },
    "1.20.4": { loader: "20.4.253", installer: null, offered: true, map: null, fabricApi: null },
    "1.20.1": { loader: "47.1.106", installer: null, offered: true, map: null, fabricApi: null },
  },
  Forge: {
    "26.3": { loader: "66.1.14", installer: null, offered: true, map: { version: "5.31-forge", id: "tJXzXGH9" }, fabricApi: null },
    "26.2": { loader: "65.1.11", installer: null, offered: true, map: { version: "5.31-forge", id: "tJXzXGH9" }, fabricApi: null },
    "26.1.2": { loader: "64.1.9", installer: null, offered: true, map: { version: "5.31-forge", id: "tJXzXGH9" }, fabricApi: null },
    "1.21.11": { loader: "61.2.7", installer: null, offered: true, map: { version: "5.16-forge", id: "cWApJfHT" }, fabricApi: null },
    "1.21.8": { loader: "58.1.26", installer: null, offered: true, map: { version: "5.13-forge", id: "mBYRhuWW" }, fabricApi: null },
    "1.21.4": { loader: "54.1.22", installer: null, offered: true, map: { version: "5.7-forge", id: "gPUpIIVC" }, fabricApi: null },
    "1.21.1": { loader: "52.1.24", installer: null, offered: true, map: { version: "5.7-forge", id: "gPUpIIVC" }, fabricApi: null },
    "1.20.6": { loader: "50.2.17", installer: null, offered: true, map: { version: "5.3-forge-1.20.6", id: "CTBCsxGK" }, fabricApi: null },
    "1.20.4": { loader: "49.2.13", installer: null, offered: true, map: { version: "5.3-forge-1.20", id: "aHbq9KFB" }, fabricApi: null },
    "1.20.1": { loader: "47.4.32", installer: null, offered: true, map: { version: "5.3-forge-1.20", id: "aHbq9KFB" }, fabricApi: null },
    "1.19.2": { loader: "43.5.0", installer: null, offered: true, map: null, fabricApi: null },
    "1.18.2": { loader: "40.3.0", installer: null, offered: true, map: null, fabricApi: null },
    "1.16.5": { loader: "36.2.34", installer: null, offered: true, map: null, fabricApi: null },
    "1.12.2": { loader: "14.23.5.2859", installer: null, offered: true, map: null, fabricApi: null },
  },
  Paper: {
    "26.3": { loader: "278", installer: null, offered: true, map: { version: "5.31-paper", id: "wTJt3v7t" }, fabricApi: null },
    "26.2": { loader: "135", installer: null, offered: true, map: { version: "5.31-paper", id: "wTJt3v7t" }, fabricApi: null },
    "26.1.2": { loader: "74", installer: null, offered: true, map: { version: "5.31-paper", id: "wTJt3v7t" }, fabricApi: null },
    "1.21.11": { loader: "133", installer: null, offered: true, map: { version: "5.16-paper", id: "Vb2ZE8bR" }, fabricApi: null },
    "1.21.8": { loader: "60", installer: null, offered: true, map: { version: "5.16-paper", id: "Vb2ZE8bR" }, fabricApi: null },
    "1.21.4": { loader: "232", installer: null, offered: true, map: { version: "5.14-paper", id: "rUyuQba7" }, fabricApi: null },
    "1.21.1": { loader: "133", installer: null, offered: true, map: { version: "5.14-paper", id: "rUyuQba7" }, fabricApi: null },
    "1.20.6": { loader: "151", installer: null, offered: true, map: { version: "5.14-paper", id: "rUyuQba7" }, fabricApi: null },
    "1.20.4": { loader: "499", installer: null, offered: true, map: { version: "5.3-spigot", id: "TL5ElRWX" }, fabricApi: null },
    "1.20.1": { loader: "196", installer: null, offered: true, map: { version: "5.3-spigot", id: "TL5ElRWX" }, fabricApi: null },
  },
  Purpur: {
    "26.3": { loader: "2662", installer: null, offered: true, map: { version: "5.31-paper", id: "wTJt3v7t" }, fabricApi: null },
    "26.2": { loader: "2633", installer: null, offered: true, map: { version: "5.31-paper", id: "wTJt3v7t" }, fabricApi: null },
    "26.1.2": { loader: "2592", installer: null, offered: true, map: { version: "5.31-paper", id: "wTJt3v7t" }, fabricApi: null },
    "1.21.11": { loader: "2568", installer: null, offered: true, map: { version: "5.16-paper", id: "Vb2ZE8bR" }, fabricApi: null },
    "1.21.8": { loader: "2497", installer: null, offered: true, map: { version: "5.16-paper", id: "Vb2ZE8bR" }, fabricApi: null },
    "1.21.4": { loader: "2416", installer: null, offered: true, map: { version: "5.14-paper", id: "rUyuQba7" }, fabricApi: null },
    "1.21.1": { loader: "2329", installer: null, offered: true, map: { version: "5.14-paper", id: "rUyuQba7" }, fabricApi: null },
    "1.20.6": { loader: "2233", installer: null, offered: true, map: { version: "5.14-paper", id: "rUyuQba7" }, fabricApi: null },
    "1.20.4": { loader: "2176", installer: null, offered: true, map: { version: "5.3-spigot", id: "TL5ElRWX" }, fabricApi: null },
    "1.20.1": { loader: "2062", installer: null, offered: true, map: { version: "5.3-spigot", id: "TL5ElRWX" }, fabricApi: null },
  },
  Vanilla: {
    "26.4.1": { loader: null, installer: null, offered: true, map: null, fabricApi: null },
    "26.3": { loader: null, installer: null, offered: true, map: null, fabricApi: null },
    "26.2": { loader: null, installer: null, offered: true, map: null, fabricApi: null },
    "26.1.2": { loader: null, installer: null, offered: true, map: null, fabricApi: null },
    "1.21.11": { loader: null, installer: null, offered: true, map: null, fabricApi: null },
    "1.21.8": { loader: null, installer: null, offered: true, map: null, fabricApi: null },
    "1.21.4": { loader: null, installer: null, offered: true, map: null, fabricApi: null },
    "1.21.1": { loader: null, installer: null, offered: true, map: null, fabricApi: null },
    "1.20.6": { loader: null, installer: null, offered: true, map: null, fabricApi: null },
    "1.20.4": { loader: null, installer: null, offered: true, map: null, fabricApi: null },
    "1.20.1": { loader: null, installer: null, offered: true, map: null, fabricApi: null },
  },
};

export const SERVER_TYPES = Object.keys(TABLE) as ServerType[];

/** The line of the table for what someone sent, or null. Also one that is not offered any more. */
export function versionRow(type: unknown, version: unknown): VersionRow | null {
  // An array with one text would pass for that text.
  if (typeof type !== "string" || typeof version !== "string") return null;
  if (!Object.hasOwn(TABLE, type)) return null;
  const versions = TABLE[type as ServerType];
  return Object.hasOwn(versions, version) ? { ...versions[version], java: MINECRAFT[version] } : null;
}

/** What can be picked for each type, newest first. */
export const offeredVersions = () =>
  Object.fromEntries(SERVER_TYPES.map((type) => [type, Object.keys(TABLE[type]).filter((version) => TABLE[type][version].offered)])) as Record<ServerType, string[]>;

/** Below 0 when a is the older one. Only for plain numbers with dots. */
export function compareVersions(a: string, b: string) {
  const [one, two] = [a, b].map((version) => version.split(".").map(Number));
  for (let i = 0; i < Math.max(one.length, two.length); i++) {
    const apart = (one[i] ?? 0) - (two[i] ?? 0);
    if (apart) return apart;
  }
  return 0;
}

export const PLAIN = /^\d+(\.\d+)*$/;
type Runs = { type: string; version: string };
/** Whether a world that ran on `from` (Server.world) may go on with `to`: never on an older version, and with a question on a newer one, another type or when nobody knows `from`. Without a world everything goes. Whether `to` exists is up to versionRow. Asked when it is saved and again at every start. */
export function versionChange(from: Runs | "unknown" | null, to: Runs): "same" | "ask" | "older" {
  if (from === null) return "same";
  if (from === "unknown") return "ask";
  const apart = compareVersions(to.version, from.version);
  if (apart < 0 || ![from, to].every(({ version }) => PLAIN.test(version))) return "older";
  return apart > 0 || to.type !== from.type ? "ask" : "same";
}

/** The version someone types for their own server jar: two or three plain numbers, from 1.7.10 on. */
export const isTypedVersion = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9]\d{0,2}(\.(0|[1-9]\d{0,2})){1,2}$/.test(value) && compareVersions(value, "1.7.10") >= 0;
