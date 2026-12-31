import { modFolder, modProblem, sameFile, type ModFile } from "../../../shared/mods.ts";
import type { Server } from "./types";

const MB = 1_000_000;
const map = (): ModFile => ({ name: "bluemap-5.9-fabric.jar", size: 6.1 * MB, on: true, ours: true });

const first = (): [string, ModFile[]][] => [
  [
    "survival/mods",
    [
      map(),
      { name: "quiet-minecarts-1.4.2+26.4.jar", size: 0.4 * MB, on: true },
      { name: "better-lanterns-2.1.0.jar", size: 1.8 * MB, on: true },
      { name: "TreeTrimmer_3.0.jar", size: 0.2 * MB, on: true },
    ],
  ],
  [
    "creative/mods",
    [
      map(),
      { name: "better-lanterns-2.1.0.jar", size: 1.8 * MB, on: true },
      { name: "wide-brush-0.9.3-fabric-26.4.jar", size: 3.2 * MB, on: true },
      { name: "[Fabric] Soft Rain 1.2.jar", size: 0.7 * MB, on: false },
      { name: "blueprint-table-4.0.1.jar", size: 11.6 * MB, on: true },
    ],
  ],
  [
    "modded/mods",
    [
      map(),
      { name: "deep-dungeons-6.2.0+1.20.1.jar", size: 48.3 * MB, on: true },
      { name: "ore-machines-1.20.1-12.4.jar", size: 27.9 * MB, on: true },
      { name: "cave-lights-1.1.jar", size: 0.3 * MB, on: false },
    ],
  ],
];

type Place = Pick<Server, "id" | "type">;

/** The files in each server's folder for mods or plugins. Both stay when its type changes, as on disk. The caller asks for the right and the state. */
export function createMods() {
  const folders = new Map(first());
  let breaks = false;
  const place = ({ id, type }: Place) => {
    const folder = modFolder(type);
    return folder && `${id}/${folder}`;
  };
  const of = (server: Place): ModFile[] | null => {
    const at = place(server);
    return at === null ? null : (folders.get(at) ?? []);
  };
  const save = (server: Place, files: ModFile[]) => {
    folders.set(place(server)!, files.toSorted((a, b) => a.name.localeCompare(b.name, "en")));
  };
  /** Someone's own file, never one of Specula. */
  const theirs = (server: Place, name: string) => {
    const file = of(server)?.find((one) => one.name === name);
    if (!file) throw new Error("This file is not there");
    if (file.ours) throw new Error("This file belongs to Specula");
    return file;
  };
  for (const at of folders.keys()) folders.set(at, folders.get(at)!.toSorted((a, b) => a.name.localeCompare(b.name, "en")));

  return {
    of,
    theirs,
    /** False when it was so already. */
    turn(server: Place, name: string, on: boolean) {
      const file = theirs(server, name);
      if (file.on === on) return false;
      save(server, of(server)!.map((one) => (one === file ? { ...file, on } : one)));
      return true;
    },
    /** The file it would replace. Throws when it cannot go there. */
    room(server: Place, { name, size }: Pick<File, "name" | "size">, replace: boolean) {
      const files = of(server);
      if (!files) throw new Error("This server loads no mods");
      const problem = modProblem({ name, size });
      if (problem) throw new Error(`This file is refused: ${problem}`);
      const old = files.find((one) => sameFile(one.name, name));
      if (old?.ours) throw new Error("This file belongs to Specula");
      if (old && !replace) throw new Error("A file with this name is there");
      return old;
    },
    /** Takes as long as 5 MB a second would. check: throws when it may not go on. */
    async send(size: number, { onProgress, signal }: { onProgress: (share: number) => void; signal: AbortSignal }, check: () => void) {
      const steps = Math.round(Math.min(15_000, Math.max(600, size / 5000)) / 100);
      for (let step = 1; step <= steps; step++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        signal.throwIfAborted();
        check();
        if (breaks && step * 2 > steps) {
          breaks = false;
          throw new Error("The upload broke off");
        }
        onProgress(step / steps);
      }
    },
    /** Only name and size are kept. */
    put(server: Place, { name, size }: Pick<File, "name" | "size">, old: ModFile | undefined) {
      save(server, [...of(server)!.filter((one) => one !== old), { name, size, on: old?.on ?? true }]);
    },
    breakNext: () => void (breaks = true),
    remove(server: Place, name: string) {
      const file = theirs(server, name);
      save(server, of(server)!.filter((one) => one !== file));
    },
    /** A long list, for the dev tools. */
    fill(server: Place) {
      const files = of(server) ?? [];
      const more = Array.from({ length: 200 }, (_, i): ModFile => ({ name: `sample-mod-${String(i + 1).padStart(3, "0")}-1.${i % 9}.jar`, size: (1 + (i % 40)) * 0.6 * MB, on: i % 7 !== 3 }));
      save(server, [...files, ...more.filter(({ name }) => !files.some((one) => sameFile(one.name, name)))].slice(0, 200));
    },
    forget(id: string) {
      for (const folder of ["mods", "plugins"]) folders.delete(`${id}/${folder}`);
    },
  };
}
