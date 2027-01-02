import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { LEAST_MEMORY } from "../../shared/newServer.ts";
import { checkNewServer, completeServers, hostMemory, serverMemory, withFolder, writeServer } from "./newServer.ts";
import type { Parts } from "./parts.ts";
import { testFolder, testParts } from "./testParts.ts";

vi.mock("node:os", async (original) => ({ ...(await original<typeof import("node:os")>()), totalmem: vi.fn(() => 64 * 2 ** 30) }));

test("the memory of the machine is whole GB, and a small one still gets a server", () => {
  const GB = 2 ** 30;
  for (const [bytes, gb] of [[0.9 * GB, LEAST_MEMORY], [1.9 * GB, LEAST_MEMORY], [3.9 * GB, 3], [64 * GB, 64]]) {
    vi.mocked(totalmem).mockReturnValue(bytes);
    expect(hostMemory()).toBe(gb);
  }
});

test("what is left for the servers comes from what is really there, so it is not rounded down twice", () => {
  const GB = 2 ** 30;
  // Sold as 4, 8 and 16 GB, and one with all of its 16.
  for (const [bytes, gb] of [[3.8 * GB, 2], [7.8 * GB, 6], [15.6 * GB, 14], [16 * GB, 14], [3.4 * GB, 1]]) {
    vi.mocked(totalmem).mockReturnValue(bytes);
    expect(serverMemory()).toBe(gb);
  }
  vi.mocked(totalmem).mockReturnValue(64 * GB);
});

const add = async (parts: Parts, name: string) => {
  const values = { name, type: "Paper", version: "1.21.11", memory: 2 } as const;
  await withFolder(parts, name, (id) => writeServer(parts, id, values, checkNewServer(parts.db, values)));
};
const ports = ({ db }: Parts) => db.prepare("SELECT id, port FROM servers WHERE removedAt IS NULL ORDER BY rowid").raw().all() as [string, number | null][];
const code = (work: Promise<unknown>) => work.then(() => "fine", (error: { code?: string }) => error.code);
const folders = ({ config }: Parts) => readdirSync(join(config.dataDir, "servers")).sort();
const fresh = () => testParts({ config: { dataDir: testFolder(), serverPorts: { from: 25565, to: 25567 } } });

test("each server gets the next free port of the range and keeps it, and a full range is said", async () => {
  const parts = fresh();
  for (const name of ["One", "Two", "Three"]) await add(parts, name);
  expect(ports(parts)).toEqual([["one", 25565], ["two", 25566], ["three", 25567]]);
  expect(await code(add(parts, "Four"))).toBe("portsFull");
  expect(folders(parts)).toEqual(["one", "three", "two"]);
  parts.db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'two'");
  await add(parts, "Four");
  expect(ports(parts)).toEqual([["one", 25565], ["three", 25567], ["four", 25566]]);
  expect(() => parts.db.exec("UPDATE servers SET port = 25565 WHERE id = 'four'")).toThrow(/constraint/);
  for (const port of [1023, 65536]) expect(() => parts.db.exec(`UPDATE servers SET port = ${port}`)).toThrow(/constraint/);
  // Another range later changes none that is there.
  parts.config.serverPorts = { from: 30000, to: 30001 };
  await completeServers(parts);
  await add(parts, "Five");
  expect(ports(parts)).toEqual([["one", 25565], ["three", 25567], ["four", 25566], ["five", 30000]]);
});

test("two at once with one id get a folder each, and a folder that is there is never taken", async () => {
  const parts = fresh();
  mkdirSync(join(parts.config.dataDir, "servers", "one-3"), { recursive: true });
  await Promise.all([add(parts, "One"), add(parts, "One!"), add(parts, "One?")]);
  expect(ports(parts).map(([id]) => id).sort()).toEqual(["one", "one-2", "one-4"]);
  expect(folders(parts)).toEqual(["one", "one-2", "one-3", "one-4"]);
});

test("without the row no folder is left, without the folder no row", async () => {
  const parts = fresh();
  parts.db.exec("CREATE TRIGGER full BEFORE INSERT ON servers BEGIN SELECT raise(ABORT, 'disk full'); END");
  await expect(add(parts, "One")).rejects.toThrow("disk full");
  expect(folders(parts)).toEqual([]);
  parts.db.exec("DROP TRIGGER full");
  rmSync(join(parts.config.dataDir, "servers"), { recursive: true });
  writeFileSync(join(parts.config.dataDir, "servers"), "in the way");
  await expect(add(parts, "One")).rejects.toThrow();
  expect(ports(parts)).toEqual([]);
});

test("servers from before get their folder and a port at the start, the oldest first, as long as there are some", async () => {
  const parts = fresh();
  const old = parts.db.prepare("INSERT INTO servers (id, name, type, version, memory, createdAt, removedAt) VALUES (?, 'One', 'Vanilla', '1.21.11', 4, ?, ?)");
  for (const [id, at, removedAt] of [["d", 4, null], ["c", 3, null], ["b", 2, null], ["gone", 0, 1], ["a", 1, null]]) old.run(id, at, removedAt);
  mkdirSync(join(parts.config.dataDir, "servers", "b", "world"), { recursive: true });
  await completeServers(parts);
  expect(Object.fromEntries(ports(parts))).toEqual({ a: 25565, b: 25566, c: 25567, d: null });
  expect(folders(parts)).toEqual(["a", "b", "c", "d"]);
  expect(readdirSync(join(parts.config.dataDir, "servers", "b"))).toEqual(["world"]);
  parts.config.serverPorts.to++;
  await completeServers(parts);
  expect(ports(parts)).toContainEqual(["d", 25568]);
});
