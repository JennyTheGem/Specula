import { existsSync, mkdirSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createBackups, type NewBackup } from "./backups.ts";
import { filledApp } from "./testAccounts.ts";
import { testFolder } from "./testParts.ts";

/** An app with a real data folder, and survival's folder for backups. */
async function withFolder() {
  const dataDir = testFolder();
  const all = await filledApp({ config: { dataDir } });
  const folder = join(dataDir, "backups", "survival");
  mkdirSync(folder, { recursive: true });
  const world = join(dataDir, "servers", "survival");
  mkdirSync(world, { recursive: true });
  writeFileSync(join(world, "level.dat"), "world");
  const put = (name: string, content = "x") => writeFileSync(join(folder, name), content);
  const rows = () => all.parts.db.prepare("SELECT server, number, bytes, found FROM backups ORDER BY server, number").raw().all();
  const last = () => all.parts.db.prepare("SELECT lastBackup FROM servers WHERE id = 'survival'").pluck().get();
  return { ...all, dataDir, folder, world, put, rows, last };
}
type Parts = Awaited<ReturnType<typeof withFolder>>["parts"];
/** What the one who asks for a backup says. */
const BY_HAND: NewBackup = { automatic: false, ran: { type: "Paper", version: "1.21.11" } };
const addRow = ({ db }: Parts, number: number, server = "survival") => db.prepare("INSERT INTO backups (server, number, at, bytes, automatic, type, version) VALUES (?, ?, 5, ?, 1, 'Fabric', '1.21.11')").run(server, number, 2 ** 30);

test("at the start half a backup goes, a file without a row gets one, and a row without its file goes", async () => {
  const { parts, folder, put, rows, last } = await withFolder();
  for (const name of ["3.tar.gz", "4.tar.gz", "5.part"]) put(name);
  utimesSync(join(folder, "4.tar.gz"), 1000, 1000);
  addRow(parts, 3);
  addRow(parts, 9);
  addRow(parts, 3, "creative");
  parts.backups.begin();
  expect(readdirSync(folder).sort()).toEqual(["3.tar.gz", "4.tar.gz"]);
  expect(rows()).toEqual([["survival", 3, 2 ** 30, 0], ["survival", 4, 1, 1]]);
  expect(parts.db.prepare("SELECT at, automatic, type, version FROM backups WHERE number = 4").raw().get()).toEqual([1_000_000, 0, null, null]);
  expect(last()).toBe(4);
  parts.backups.begin();
  expect(rows()).toHaveLength(2);
});

test("a link, a folder and a strange name stay as they are, and none is followed", async () => {
  const { parts, dataDir, folder, put, rows } = await withFolder();
  const strange = ["01.tar.gz", "0.tar.gz", "1.tar", "notes.txt", "1.part.old", "-1.tar.gz", "1e3.tar.gz", "9999999999.tar.gz", "1234567890123456.part"];
  for (const name of strange) put(name);
  mkdirSync(join(folder, "7.tar.gz"));
  mkdirSync(join(folder, "8.part"));
  const away = join(dataDir, "away");
  mkdirSync(away);
  writeFileSync(join(away, "1.tar.gz"), "x");
  writeFileSync(join(away, "2.part"), "x");
  symlinkSync(away, join(folder, "6.tar.gz"), "junction");
  symlinkSync(away, join(dataDir, "backups", "creative"), "junction");
  mkdirSync(join(dataDir, "backups", "unknown"));
  writeFileSync(join(dataDir, "backups", "unknown", "1.part"), "x");
  // Its file was replaced by a link.
  addRow(parts, 6);
  parts.backups.begin();
  expect(rows()).toEqual([]);
  expect(readdirSync(folder).sort()).toEqual([...strange, "6.tar.gz", "7.tar.gz", "8.part"].sort());
  expect(readdirSync(away)).toEqual(["1.tar.gz", "2.part"]);
  expect(existsSync(join(dataDir, "backups", "unknown", "1.part"))).toBe(true);
});

test("a server that is added has the backups of an earlier one with its id right away", async () => {
  const { dataDir, open, rows } = await withFolder();
  const old = join(dataDir, "backups", "sky-block");
  mkdirSync(old);
  for (const name of ["3.tar.gz", "4.part"]) writeFileSync(join(old, name), "x");
  const page = open();
  await page.signIn("olivia");
  const stream = await page.listen();
  expect(await page.call("POST", "/api/servers", { name: "Sky Block", type: "Paper", version: "1.21.11", memory: 2 })).toEqual([204, ""]);
  expect([rows(), readdirSync(old)]).toEqual([[["sky-block", 3, 1, 1]], ["3.tar.gz"]]);
  await expect.poll(() => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === "sky-block" ? [event.server.backups.map(({ id }) => id)] : [])).at(-1)).toEqual(["3"]);
  stream.stream.destroy();
});

test("one folder that fails does not keep the others from being looked at", async () => {
  const { parts, put, rows } = await withFolder();
  put("1.tar.gz");
  parts.db.prepare("INSERT INTO servers (id, name, type, version, memory, createdAt) VALUES ('../x', 'x', 'Fabric', '1', 2, -1)").run();
  const said: string[] = [];
  createBackups(parts, { say: (line) => said.push(line) }).begin();
  expect(rows()).toEqual([["survival", 1, 1, 1]]);
  expect(said).toEqual([expect.stringContaining("Not an id")]);
});

test("only who manages a server sees its backups, the newest number first", async () => {
  const { parts, fill, open, put } = await withFolder();
  put("12.tar.gz", "x".repeat(1024));
  await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  addRow(parts, 7);
  addRow(parts, 2, "creative");
  put("7.tar.gz");
  mkdirSync(join(parts.config.dataDir, "backups", "creative"));
  writeFileSync(join(parts.config.dataDir, "backups", "creative", "2.tar.gz"), "x");
  const seen: Record<string, unknown> = {};
  const pages = new Map<string, Awaited<ReturnType<ReturnType<typeof open>["listen"]>>>();
  for (const who of ["jonas", "mira", "nora", "adam", "olivia"]) {
    const page = open();
    await page.signIn(who);
    pages.set(who, await page.listen());
  }
  const said = (who: string) => Object.fromEntries(pages.get(who)!.heard().flatMap((event) => (event.type === "server" ? [[event.server.id, event.server.backups.map(({ id }) => id)]] : [])));
  expect(said("olivia")).toEqual({ survival: ["7"], creative: ["2"] });
  parts.backups.begin();
  // The live data brings the new one.
  await expect.poll(() => said("olivia").survival).toEqual(["12", "7"]);
  for (const who of pages.keys()) seen[who] = said(who);
  const all = { survival: ["12", "7"], creative: ["2"] };
  expect(seen).toEqual({ jonas: { survival: [] }, mira: { survival: [] }, nora: { survival: ["12", "7"], creative: [] }, adam: all, olivia: all });
  const [found, ours] = pages.get("nora")!.heard().flatMap((event) => (event.type === "server" && event.server.id === "survival" ? [event.server.backups] : [])).at(-1)!;
  expect(found).toMatchObject({ size: 1024 / 2 ** 30, automatic: false, ran: null });
  expect(ours).toEqual({ id: "7", at: 5, size: 1, automatic: true, ran: { type: "Fabric", version: "1.21.11" } });
});

test("a new backup is a file, a row and an event, and its number is never given again", async () => {
  const { parts, open, folder, put, rows, last } = await withFolder();
  const page = open();
  await page.signIn("olivia");
  const stream = await page.listen();
  put("4.tar.gz");
  put("notes.txt");
  put("9999999999.tar.gz");
  expect(await parts.backups.write("survival", BY_HAND)).toBe(5);
  const { size, mode } = statSync(join(folder, "5.tar.gz"));
  if (process.platform === "linux") expect(mode & 0o777).toBe(0o600);
  expect(rows()).toEqual([["survival", 5, size, 0]]);
  await expect.poll(() => stream.heard().flatMap((event) => (event.type === "server" ? [event.server.backups] : [])).at(-1)).toEqual([{ id: "5", at: expect.any(Number), size: size / 2 ** 30, automatic: false, ran: { type: "Paper", version: "1.21.11" } }]);
  rmSync(join(folder, "5.tar.gz"));
  parts.db.exec("DELETE FROM backups");
  expect(await parts.backups.write("survival", { ...BY_HAND, check: async () => true })).toBe(6);
  expect(parts.db.prepare("SELECT inDoubt, leftOut FROM backups WHERE number = 6").raw().get()).toEqual([1, 0]);
  rmSync(join(folder, "6.tar.gz"));
  parts.backups.begin();
  expect([await parts.backups.write("survival", BY_HAND), last()]).toEqual([7, 7]);
  parts.live.close();
});

test("a folder that has the next name costs its number and no backup", async () => {
  const { parts, folder, rows } = await withFolder();
  mkdirSync(join(folder, "1.tar.gz"));
  mkdirSync(join(folder, "2.part"));
  expect(await parts.backups.write("survival", BY_HAND)).toBe(3);
  expect(rows()).toHaveLength(1);
});

(process.platform === "linux" ? test : test.skip)("nobody else on the machine can look into the folders it makes", async () => {
  const { parts, dataDir, folder } = await withFolder();
  rmSync(join(dataDir, "backups"), { recursive: true });
  await parts.backups.write("survival", BY_HAND);
  expect([join(dataDir, "backups"), folder].map((path) => (statSync(path).mode & 0o777).toString(8))).toEqual(["700", "700"]);
});

test("one that fails or is stopped at any moment leaves nothing behind", async () => {
  const { parts, world, folder, put, rows } = await withFolder();
  const nothing = () => expect([readdirSync(folder), rows()]).toEqual([[], []]);
  const fail = (how: Partial<NewBackup>) => expect(parts.backups.write("survival", { ...BY_HAND, ...how })).rejects;
  await fail({ most: 1 }).toThrow("larger than it was");
  nothing();
  const seen: object[] = [];
  await fail({ check: async (made) => (seen.push(made), Promise.reject(new Error("It ran in between"))) }).toThrow("in between");
  expect(seen).toEqual([{ bytes: expect.any(Number), leftOut: 0 }]);
  nothing();
  const during = new AbortController();
  await fail({ signal: during.signal, check: async () => (during.abort(new Error("enough")), false) }).toThrow("enough");
  nothing();
  await fail({ signal: AbortSignal.abort(new Error("enough")) }).toThrow("enough");
  nothing();
  // Its file has the name already.
  const late = new AbortController();
  late.signal.throwIfAborted = () => {
    if (readdirSync(folder).some((name) => name.endsWith(".tar.gz"))) throw new Error("just in time");
  };
  await fail({ signal: late.signal }).toThrow("just in time");
  nothing();
  // The row cannot be written.
  parts.db.exec("CREATE TRIGGER full BEFORE INSERT ON backups BEGIN SELECT raise(ABORT, 'disk is full'); END");
  await fail({}).toThrow("disk is full");
  nothing();
  parts.db.exec("DROP TRIGGER full");
  // Someone puts a file there meanwhile: it stays as it is.
  const number = (parts.db.prepare("SELECT lastBackup FROM servers WHERE id = 'survival'").pluck().get() as number) + 1;
  await fail({ check: async () => (put(`${number}.tar.gz`, "theirs"), false) }).toThrow("Someone put a file");
  expect([readdirSync(folder), statSync(join(folder, `${number}.tar.gz`)).size]).toEqual([[`${number}.tar.gz`], 6]);
  rmSync(world, { recursive: true });
  await fail({}).toThrow("missing");
  expect(rows()).toEqual([]);
});

test("one server writes one at a time, and never through a link in place of its folder", async () => {
  const { parts, dataDir, world, rows } = await withFolder();
  const first = parts.backups.write("survival", BY_HAND);
  await expect(parts.backups.write("survival", BY_HAND)).rejects.toMatchObject({ code: "busy" });
  await first;
  expect(rows()).toHaveLength(1);
  mkdirSync(join(dataDir, "servers", "creative"));
  symlinkSync(world, join(dataDir, "backups", "creative"), "junction");
  await expect(parts.backups.write("creative", BY_HAND)).rejects.toThrow("Something else");
  expect(readdirSync(world)).toEqual(["level.dat"]);
  await expect(parts.backups.write("old", BY_HAND)).rejects.toThrow("not there any more");
  expect(existsSync(join(dataDir, "backups", "old"))).toBe(false);
  await expect(parts.backups.write("../servers", BY_HAND)).rejects.toThrow("Not an id");
});
