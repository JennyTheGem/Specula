import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CONFIRMED } from "./auth/sessions.ts";
import { filledApp } from "./testAccounts.ts";
import { testFolder } from "./testParts.ts";

/** Two servers with backups, and nora who is admin of survival and helper of creative. */
async function withBackups(given: Parameters<typeof filledApp>[0] = {}) {
  const dataDir = testFolder();
  let now = Date.now();
  const all = await filledApp({ clock: () => now, ...given, config: { dataDir } });
  await all.fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  const file = (server: string, number: number | string) => join(dataDir, "backups", server, `${number}.tar.gz`);
  for (const server of ["survival", "creative"]) {
    mkdirSync(join(dataDir, "servers", server), { recursive: true });
    mkdirSync(join(dataDir, "backups", server), { recursive: true });
  }
  for (const number of [1, 2]) writeFileSync(file("survival", number), `backup ${number} `.repeat(100));
  writeFileSync(file("creative", 3), "creative");
  all.parts.backups.begin();
  return {
    ...all,
    dataDir,
    file,
    pass: (ms: number) => (now += ms),
    as: async (name: string) => {
      const page = all.open();
      await page.signIn(name);
      return page;
    },
    rows: () => all.parts.db.prepare("SELECT server, number FROM backups ORDER BY server, number").raw().all(),
    log: () => all.parts.db.prepare("SELECT kind, name, server, details FROM activity WHERE kind LIKE 'backup%' ORDER BY id").raw().all(),
    at: (number: number) => all.parts.db.prepare("SELECT at FROM backups WHERE number = ?").pluck().get(number),
  };
}

test("who manages a server deletes a backup of it: the file, the row, an event and a line in the log", async () => {
  const { as, file, rows, log, at } = await withBackups();
  const [nora, olivia, mira] = [await as("nora"), await as("olivia"), await as("mira")];
  const stream = await olivia.listen();
  const when = at(1);
  expect(await mira.call("DELETE", "/api/servers/survival/backups/1")).toEqual([403, { error: "forbidden" }]);
  expect(await nora.call("DELETE", "/api/servers/creative/backups/3")).toEqual([403, { error: "forbidden" }]);
  expect(rows()).toHaveLength(3);
  expect(await nora.call("DELETE", "/api/servers/survival/backups/1")).toEqual([204, ""]);
  expect([existsSync(file("survival", 1)), rows()]).toEqual([false, [["creative", 3], ["survival", 2]]]);
  expect(log()).toEqual([["backupDeleted", "nora", "survival", JSON.stringify({ of: when })]]);
  await expect.poll(() => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === "survival" ? [event.server.backups.map(({ id }) => id)] : [])).at(-1)).toEqual(["2"]);
  // Someone was faster.
  expect(await nora.call("DELETE", "/api/servers/survival/backups/1")).toEqual([204, ""]);
  expect(log()).toHaveLength(1);
  stream.stream.destroy();
});

test("deleting asks for the password again after a while, and only for a backup that is there", async () => {
  const { as, pass, rows } = await withBackups();
  const page = await as("nora");
  pass(CONFIRMED);
  expect(await page.call("DELETE", "/api/servers/survival/backups/1")).toEqual([403, { error: "confirm" }]);
  expect(rows()).toHaveLength(3);
  expect(await page.call("DELETE", "/api/servers/survival/backups/9")).toEqual([204, ""]);
  await page.call("POST", "/api/session/confirm", { account: page.me(), password: "correct-horse-battery" });
  expect(await page.call("DELETE", "/api/servers/survival/backups/1")).toEqual([204, ""]);
  expect(rows()).toHaveLength(2);
});

test("no id reaches the backup of another server or anything else", async () => {
  const { as, dataDir, file, rows, log } = await withBackups();
  const page = await as("olivia");
  const all = () => readdirSync(dataDir, { recursive: true, encoding: "utf8" }).sort();
  const before = all();
  for (const id of ["3", "..%2Fcreative%2F3", "..%5Ccreative%5C3", "%2Fetc%2Fpasswd", "C%3A%5Cx", "1.tar.gz", "01", "1e0", "+1", "1.0", "%201", "-1", "0", "NaN", "9".repeat(400), "1%00"]) expect([id, (await page.send("DELETE", `/api/servers/survival/backups/${id}`)).statusCode]).toEqual([id, 204]);
  for (const server of ["..", "..%2Fbackups%2Fsurvival", "old", "nobody"]) expect((await page.send("DELETE", `/api/servers/${server}/backups/1`)).statusCode).toBe(404);
  expect([all(), rows().length, log()]).toEqual([before, 3, []]);
  // A link that took the place of a file: only the row goes.
  const away = join(dataDir, "away");
  mkdirSync(away);
  writeFileSync(join(away, "kept"), "x");
  rmSync(file("survival", 2));
  symlinkSync(away, file("survival", 2), "junction");
  expect(await page.call("DELETE", "/api/servers/survival/backups/2")).toEqual([204, ""]);
  expect([rows().length, readdirSync(away), readdirSync(join(dataDir, "backups", "survival"))]).toEqual([2, ["kept"], ["1.tar.gz", "2.tar.gz"]]);
});

test("nothing is deleted while a backup of this server is written, and one that cannot be deleted stays in the list", async () => {
  const { parts, as, file, rows, log } = await withBackups();
  const page = await as("nora");
  let end = () => {};
  const writing = parts.backups.write("survival", { automatic: false, ran: null, check: () => new Promise((done) => (end = () => done(false))) });
  await expect.poll(() => String(end)).toContain("done");
  expect(await page.call("DELETE", "/api/servers/survival/backups/1")).toEqual([503, { error: "busy" }]);
  end();
  await writing;
  expect(rows()).toHaveLength(4);
  const both = await Promise.all([page.call("DELETE", "/api/servers/survival/backups/1"), page.call("DELETE", "/api/servers/survival/backups/2")]);
  expect(both.map(([status]) => status).sort()).toEqual([204, 503]);
  expect(log()).toHaveLength(1);
  // The row goes only after the file.
  const left = existsSync(file("survival", 1)) ? 1 : 2;
  parts.db.exec("CREATE TRIGGER full BEFORE DELETE ON backups BEGIN SELECT raise(ABORT, 'disk is full'); END");
  expect((await page.call("DELETE", `/api/servers/survival/backups/${left}`))[0]).toBe(500);
  expect([existsSync(file("survival", left)), log().length]).toEqual([false, 1]);
  parts.db.exec("DROP TRIGGER full");
  expect((await page.call("DELETE", `/api/servers/survival/backups/${left}`))[0]).toBe(204);
  expect(rows()).toEqual([["creative", 3], ["survival", 3]]);
});
