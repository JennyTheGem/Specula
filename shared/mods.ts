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
