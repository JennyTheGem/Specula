import { existsSync, mkdirSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createBackups } from "./backups.ts";
import { filledApp } from "./testAccounts.ts";
import { testFolder } from "./testParts.ts";

/** An app with a real data folder, and survival's folder for backups. */
async function withFolder() {
  const dataDir = testFolder();
  const all = await filledApp({ config: { dataDir } });
  const folder = join(dataDir, "backups", "survival");
  mkdirSync(folder, { recursive: true });
  const put = (name: string, content = "x") => writeFileSync(join(folder, name), content);
  const rows = () => all.parts.db.prepare("SELECT server, number, bytes, found FROM backups ORDER BY server, number").raw().all();
  const last = () => all.parts.db.prepare("SELECT lastBackup FROM servers WHERE id = 'survival'").pluck().get();
  return { ...all, dataDir, folder, put, rows, last };
}
type Parts = Awaited<ReturnType<typeof withFolder>>["parts"];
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
