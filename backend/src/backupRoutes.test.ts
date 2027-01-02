import { once } from "node:events";
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { connect, type AddressInfo, type Socket } from "node:net";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { CONFIRMED } from "./auth/sessions.ts";
import { MAX_DOWNLOADS, OPENS } from "./backupRoutes.ts";
import { TIMES } from "./backups.ts";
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

test("who deletes the same backup a moment later waits for it and hears that it is gone", async () => {
  const { as, rows, log } = await withBackups();
  const [nora, olivia] = [await as("nora"), await as("olivia")];
  const both = await Promise.all([nora, olivia, nora].map((page) => page.call("DELETE", "/api/servers/survival/backups/1")));
  expect(both).toEqual([[204, ""], [204, ""], [204, ""]]);
  expect([rows(), log().length]).toEqual([[["creative", 3], ["survival", 2]], 1]);
  expect((await nora.call("DELETE", "/api/servers/survival/backups/2"))[0]).toBe(204);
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

type All = Awaited<ReturnType<typeof withBackups>>;
type Page = Awaited<ReturnType<All["as"]>>;
/** Asks for an address and gives it. */
const addressOf = async (page: Page, backup: number | string = 1, server = "survival") => (await page.send("POST", `/api/servers/${server}/backups/${backup}/download`)).json<{ address: string }>().address;
const GONE = [404, { error: "unknown" }];

test("a download is the whole file under the name of its server, once", async () => {
  const { as, log, at } = await withBackups();
  const page = await as("nora");
  const address = await addressOf(page);
  expect(address).toMatch(/^\/api\/backups\/[\w-]{22}$/);
  expect(log()).toEqual([]);
  const answer = await page.send("GET", address);
  expect([answer.statusCode, answer.body]).toEqual([200, "backup 1 ".repeat(100)]);
  expect(answer.headers).toMatchObject({ "content-type": "application/gzip", "content-length": "900", "content-disposition": 'attachment; filename="survival-1.tar.gz"', "cache-control": "no-store", "accept-ranges": "none", connection: "close", "x-content-type-options": "nosniff" });
  expect(log()).toEqual([["backupDownloaded", "nora", "survival", JSON.stringify({ of: at(1) })]]);
  expect(await page.call("GET", address)).toEqual(GONE);
  expect(log()).toHaveLength(1);
});

test("an address works only for the session that asked, and every refusal is the same", async () => {
  let time = 0;
  const { parts, as, open, ids, file } = await withBackups({ steady: () => time });
  const page = await as("nora");
  const sameAccount = await as("nora");
  const owner = await as("olivia");
  const address = await addressOf(page);
  for (const other of [open(), sameAccount, owner]) expect(await other.call("GET", address)).toEqual(GONE);
  expect(await page.call("HEAD", address)).toEqual([404, ""]);
  for (const wrong of ["x", "..", "%2e%2e%2f1", address.slice(-22, -1), `${address.slice(-22)}A`]) expect((await page.send("GET", `/api/backups/${wrong}`)).statusCode).toBe(404);
  // None of them used it up.
  time = OPENS - 1;
  expect((await page.send("GET", address)).statusCode).toBe(200);
  const late = await addressOf(page);
  time += OPENS;
  expect(await page.call("GET", late)).toEqual(GONE);
  const gone = await addressOf(page, 2);
  rmSync(file("survival", 2));
  expect(await page.call("GET", gone)).toEqual(GONE);
  const [lost, ended] = [await addressOf(page), await addressOf(sameAccount)];
  parts.db.prepare("UPDATE roles SET role = 'moderator' WHERE account = ?").run(page.me());
  expect(await page.call("GET", lost)).toEqual(GONE);
  parts.sessions.change(({ end }) => end({ account: sameAccount.me() }));
  expect(await sameAccount.call("GET", ended)).toEqual(GONE);
  const given = await addressOf(owner);
  parts.db.prepare("UPDATE accounts SET ownPassword = 0 WHERE id = ?").run(owner.me());
  expect(await owner.call("GET", given)).toEqual(GONE);
  parts.db.prepare("UPDATE accounts SET ownPassword = 1 WHERE id = ?").run(owner.me());
  const removed = await addressOf(owner);
  parts.db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'survival'");
  expect(await owner.call("GET", removed)).toEqual(GONE);
  expect(ids.olivia).toBe(owner.me());
});

test("an address needs the right, the password of the last minutes, and a backup of this server", async () => {
  const { as, pass } = await withBackups();
  const [nora, mira, jonas] = [await as("nora"), await as("mira"), await as("jonas")];
  const ask = (page: Page, server: string, backup: string) => page.call("POST", `/api/servers/${server}/backups/${backup}/download`);
  for (const [page, server] of [[mira, "survival"], [jonas, "survival"], [nora, "creative"]] as const) expect(await ask(page, server, "3")).toEqual([403, { error: "forbidden" }]);
  for (const id of ["3", "9", "..%2Fcreative%2F3", "1.tar.gz", "01"]) expect([id, await ask(nora, "survival", id)]).toEqual([id, GONE]);
  pass(CONFIRMED);
  expect(await ask(nora, "survival", "1")).toEqual([403, { error: "confirm" }]);
});

test("a backup whose file someone took away gets no address, and can still be deleted", async () => {
  const { as, file, rows, log, pass } = await withBackups();
  const page = await as("nora");
  rmSync(file("survival", 1));
  pass(CONFIRMED);
  // Nobody types the password for nothing.
  expect(await page.call("POST", "/api/servers/survival/backups/1/download")).toEqual(GONE);
  expect(log()).toEqual([]);
  await page.call("POST", "/api/session/confirm", { account: page.me(), password: "correct-horse-battery" });
  expect(await page.call("DELETE", "/api/servers/survival/backups/1")).toEqual([204, ""]);
  expect(rows()).toEqual([["creative", 3], ["survival", 2]]);
});

test("only the newest few addresses of an account wait", async () => {
  const { as } = await withBackups();
  const [page, second, owner] = [await as("nora"), await as("nora"), await as("olivia")];
  const other = await addressOf(owner);
  const all: string[] = [];
  for (let i = 0; i < MAX_DOWNLOADS; i++) all.push(await addressOf(page));
  await addressOf(second);
  expect(await page.call("GET", all[0])).toEqual(GONE);
  for (const [who, address] of [[page, all[1]], [page, all.at(-1)!], [owner, other]] as const) expect((await who.send("GET", address)).statusCode).toBe(200);
});

test("who loses the right or hangs up while the file is opened gets nothing, and it is closed again", async () => {
  const { app, parts, as, log } = await withBackups();
  const page = await as("nora");
  const open = parts.backups.open;
  let meanwhile = async () => {};
  const fds: (() => number)[] = [];
  parts.backups.open = async (...what) => {
    const found = await open(...what);
    fds.push(() => found!.handle.fd);
    await meanwhile();
    return found;
  };
  await app.listen({ port: 0, host: "127.0.0.1" });
  const socket = connect((app.server.address() as AddressInfo).port, "127.0.0.1").on("error", () => {});
  onTestFinished(async () => (socket.destroy(), app.close()));
  const [there] = (await once(app.server, "connection")) as [Socket];
  meanwhile = async () => {
    socket.destroy();
    await once(there, "close");
  };
  socket.write(requestOf(page, await addressOf(page)));
  await expect.poll(() => fds.map((fd) => fd())).toEqual([-1]);
  const address = await addressOf(page);
  meanwhile = async () => void parts.db.prepare("DELETE FROM roles WHERE account = ?").run(page.me());
  expect(await page.call("GET", address)).toEqual(GONE);
  expect([fds.map((fd) => fd()), log()]).toEqual([[-1, -1], []]);
});

test("an empty file is an empty download", async () => {
  const { parts, as, file } = await withBackups();
  writeFileSync(file("survival", 5), "");
  parts.backups.begin();
  const page = await as("olivia");
  const answer = await page.send("GET", await addressOf(page, 5));
  expect([answer.statusCode, answer.headers["content-length"], answer.body]).toEqual([200, "0", ""]);
});

/** As a browser sends it. */
const requestOf = (page: Page, address: string) => `GET ${address} HTTP/1.1\r\nHost: localhost:8080\r\nCookie: ${[...page.cookies].map((pair) => pair.join("=")).join("; ")}\r\n\r\n`;

/** A real connection that asks for a large backup, so many times at once, and reads only its start. */
async function slowReader(times: Partial<typeof TIMES>, asks = 1) {
  const all = await withBackups();
  const { app, parts, file } = all;
  writeFileSync(file("survival", 1), Buffer.alloc(200 * 2 ** 20));
  parts.backups.times = { ...TIMES, ...times };
  const handles: { fd: number }[] = [];
  const open = parts.backups.open;
  parts.backups.open = async (...what) => {
    const found = await open(...what);
    if (found) handles.push(found.handle);
    return found;
  };
  const page = await all.as("nora");
  await app.listen({ port: 0, host: "127.0.0.1" });
  const sockets: Socket[] = [];
  onTestFinished(async () => (sockets.forEach((socket) => socket.destroy()), app.close()));
  const read = async (who: Page, times = 1) => {
    const addresses: string[] = [];
    for (let i = 0; i < times; i++) addresses.push(await addressOf(who));
    const socket = connect((app.server.address() as AddressInfo).port, "127.0.0.1").on("error", () => {});
    sockets.push(socket);
    socket.write(addresses.map((address) => requestOf(who, address)).join(""));
    const [first] = (await once(socket, "data")) as [Buffer];
    expect(first.toString("latin1")).toContain("200 OK");
    socket.pause();
    return socket;
  };
  const socket = await read(page, asks);
  const which = () => handles.map(({ fd }) => fd !== -1);
  const isOpen = () => which().includes(true);
  await expect.poll(() => handles.length).toBe(asks);
  expect(isOpen()).toBe(true);
  return { ...all, page, socket, isOpen, read, which };
}

test("nobody who reads nothing keeps a file open", async () => {
  const { isOpen } = await slowReader({ idle: 200 });
  await expect.poll(isOpen).toBe(false);
});

test("a download ends with its connection", async () => {
  const { socket, isOpen } = await slowReader({});
  socket.destroy();
  await expect.poll(isOpen).toBe(false);
});

test("two downloads over one connection leave no file open when it hangs up", async () => {
  const { socket, isOpen, which, log } = await slowReader({}, 2);
  // The second has to wait for the first, so it is refused.
  await expect.poll(which).toEqual([true, false]);
  expect(log()).toHaveLength(1);
  socket.destroy();
  await expect.poll(isOpen).toBe(false);
});

test("one more download than an account may have ends its oldest", async () => {
  const { page, as, read, which } = await slowReader({});
  const [second, owner] = [await as("nora"), await as("olivia")];
  await read(owner);
  for (let i = 1; i < MAX_DOWNLOADS; i++) await read(page);
  expect(which()).toEqual(Array(MAX_DOWNLOADS + 1).fill(true));
  await read(second);
  await expect.poll(which).toEqual([false, ...Array(MAX_DOWNLOADS + 1).fill(true)]);
});

test("a download ends after its longest time, also while someone reads", async () => {
  const { isOpen } = await slowReader({ look: 20, longest: 300 });
  await expect.poll(isOpen).toBe(false);
});

test("a download ends with the session, its cookie, the right and the backup", async () => {
  for (const end of [
    ({ parts, page }: Awaited<ReturnType<typeof slowReader>>) => parts.sessions.change((changing) => changing.end({ account: page.me() })),
    ({ parts, page }: Awaited<ReturnType<typeof slowReader>>) => parts.db.prepare("DELETE FROM roles WHERE account = ?").run(page.me()),
    // As a new password does, so that a copy of the old cookie is worth nothing.
    ({ parts, page }: Awaited<ReturnType<typeof slowReader>>) => parts.sessions.change(({ renew }) => renew(parts.sessions.list(page.me())[0].id)),
    async ({ page }: Awaited<ReturnType<typeof slowReader>>) => expect(await page.call("DELETE", "/api/servers/survival/backups/1")).toEqual([204, ""]),
  ]) {
    const all = await slowReader({ look: 20 });
    await new Promise((done) => setTimeout(done, 100));
    expect(all.isOpen()).toBe(true);
    await end(all);
    await expect.poll(all.isOpen).toBe(false);
  }
});

test("a download does not keep Specula from ending", async () => {
  const { app, isOpen } = await slowReader({});
  await app.close();
  await expect.poll(isOpen).toBe(false);
});
