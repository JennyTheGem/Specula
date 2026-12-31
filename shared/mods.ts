/** Where the mods or plugins of a server lie, in its own folder. */
export type ModFolder = "mods" | "plugins";

const FOLDERS = new Map<string, ModFolder>([
  ["Fabric", "mods"],
  ["Quilt", "mods"],
  ["Forge", "mods"],
  ["NeoForge", "mods"],
  ["Paper", "plugins"],
  ["Purpur", "plugins"],
]);
/** Null for a type that loads none, such as Vanilla. */
export const modFolder = (type: string): ModFolder | null => FOLDERS.get(type) ?? null;

/** One file. The name comes from strangers and is all anyone knows about it. size in bytes. on: false while the file on disk ends in .disabled, the name here never does. ours: Specula put it there, such as the map, so nobody changes it here. */
export type ModFile = { name: string; size: number; on: boolean; ours?: true };

/** Windows and macOS keep one file for both. */
export const sameFile = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** For the eye: one that lies there already can hold characters that turn the text around or cannot be seen. */
export const shownName = (name: string) => name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "\uFFFD");

/** In bytes. */
export const MAX_MOD = 100_000_000;
export const MAX_MOD_NAME = 100;
export type ModProblem = "type" | "long" | "name" | "reserved" | "empty" | "size";

/** What is wrong with a file someone wants to upload, or null. A name becomes a file on the machine, so only characters that no system treats as special. */
export function modProblem({ name, size }: { name: string; size: number }): ModProblem | null {
  if (!name.endsWith(".jar")) return "type";
  if (name.length > MAX_MOD_NAME) return "long";
  if (!/^[A-Za-z0-9_[(][A-Za-z0-9 ._+()[\]-]*$/.test(name)) return "name";
  // Windows takes these for devices, whatever comes after the first dot.
  if (/^(con|prn|aux|nul|com\d|lpt\d) *\./i.test(name)) return "reserved";
  if (!(size > 0)) return "empty";
  return size > MAX_MOD ? "size" : null;
}
