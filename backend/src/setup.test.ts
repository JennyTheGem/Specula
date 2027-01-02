import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { join } from "node:path";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { offeredVersions, SERVER_TYPES, TABLE } from "../../shared/minecraftVersions.ts";
import { SETUP_LETTERS } from "../../shared/setupCode.ts";
import { buildApp } from "./app.ts";
import { migrate, migrations } from "./db.ts";
import { createDisk } from "./disk.ts";
import { MOST_SLOW, startSetup } from "./setup.ts";
import { browser, filledApp, openLimits, PASSWORD } from "./testAccounts.ts";
import { testFolder, testParts } from "./testParts.ts";

afterEach(() => vi.useRealTimers());

const DAY = 86_400_000;
const WRONG = "AAAA-AAAA";
const NO = [403, { error: "forbidden" }];

const turn = () => new Promise((resolve) => setImmediate(resolve));
/** Until everything that waits for no pause is done. expect.poll would move the fake time on. */
const rest = async () => {
  for (let i = 0; i < 100; i++) await turn();
};
/** Lets the pauses pass until the answer is there. Needs the fake setTimeout. */
async function skipPause<T>(answer: Promise<T>) {
  let done = false;
  void answer.then(() => (done = true));
  while (!done) {
    vi.advanceTimersByTime(1000);
    await turn();
  }
  return answer;
}

/** A fresh install that waits for its code. at turns both clocks, from: where the calls come from. */
function fresh({ config, ...given }: Parameters<typeof testParts>[0] = {}) {
  let time = 1_800_000_000_000;
  const parts = testParts({ clock: () => time, steady: () => time, config: { publicUrl: "http://localhost:8080", dataDir: testFolder(), ...config }, ...given });
  const app = buildApp(parts);
  const code = startSetup(parts)!;
  const send = async (typed: string, from = "192.0.2.1", cookies = new Map<string, string>()) => {
    const answer = await app.inject({
      method: "POST",
      url: "/api/setup/code",
      remoteAddress: from,
      headers: { host: "localhost:8080", origin: "http://localhost:8080", "x-specula": "1", cookie: [...cookies].map((pair) => pair.join("=")).join("; ") },
      payload: { code: typed },
    });
    for (const { name, value } of answer.cookies) cookies.set(name, value);
    return answer;
  };
  /** The answer without the wait for it. */
  const type = async (...what: Parameters<typeof send>) => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const { body } = await skipPause(send(...what));
    vi.useRealTimers();
    return JSON.parse(body);
  };
  /** A browser that typed the code. */
  const accepted = async () => {
    const page = browser(app);
    await send(code, undefined, page.cookies);
    return page;
  };
  return { parts, app, code, send, type, accepted, pass: (ms: number) => (time += ms), open: () => browser(app) };
}

test("the code has eight characters that nobody confuses, and each start makes a new one", () => {
  const { parts, code } = fresh();
  const codes = [code, ...Array.from({ length: 300 }, () => startSetup(parts)!)];
  for (const each of codes) expect(each).toMatch(new RegExp(`^[${SETUP_LETTERS}]{4}-[${SETUP_LETTERS}]{4}$`));
  expect(new Set(codes).size).toBe(codes.length);
  expect(new Set(codes.join("").replaceAll("-", "")).size).toBe(SETUP_LETTERS.length);
  expect(SETUP_LETTERS).not.toMatch(/[IO01]/);
  expect(parts.db.prepare("SELECT count(*) FROM setupCode").pluck().get()).toBe(1);
});

test("the right code counts in any spelling, and the cookie it gives is stored only as a hash", async () => {
  const { parts, code, type, send, open } = fresh();
  const page = open();
  expect(await page.call("GET", "/api/setup")).toEqual([200, { accepted: false, waitFor: 0 }]);
  const answer = await send(` ${code.toLowerCase().replace("-", " - ")} `, undefined, page.cookies);
  expect([answer.statusCode, answer.json()]).toEqual([200, { accepted: true, waitFor: 0 }]);
  expect(answer.headers["set-cookie"]).toMatch(/^specula-setup=[\w-]{43}; Max-Age=86400; Path=\/; HttpOnly; SameSite=Strict$/);
  expect(await page.call("GET", "/api/setup")).toEqual([200, { accepted: true, waitFor: 0 }]);
  // Whoever is in stays in, whatever they type.
  expect(await type(WRONG, undefined, page.cookies)).toEqual({ accepted: true, waitFor: 0 });
  // It works for a second browser too.
  expect(await type(code)).toEqual({ accepted: true, waitFor: 0 });
  const stored = parts.db.prepare("SELECT hash FROM setupCode UNION ALL SELECT tokenHash FROM setupBrowsers").pluck().all() as Buffer[];
  expect(stored.map((hash) => hash.length)).toEqual([32, 32, 32]);
  for (const hash of stored) {
    page.cookies.set("specula-setup", hash.toString("base64url"));
    expect(await page.call("GET", "/api/setup")).toEqual([200, { accepted: false, waitFor: 0 }]);
  }
});

test("a restart ends the old code, and the accepted browser stays accepted for a day", async () => {
  const { parts, code, type, send, pass, open } = fresh();
  const page = open();
  await send(code, undefined, page.cookies);
  const next = startSetup(parts)!;
  const again = browser(buildApp(parts), page.cookies);
  const accepted = async () => (await again.call("GET", "/api/setup"))[1];
  expect(await type(code)).toEqual({ accepted: false, waitFor: 0 });
  expect(await type(next)).toEqual({ accepted: true, waitFor: 0 });
  pass(DAY - 1);
  expect(await accepted()).toEqual({ accepted: true, waitFor: 0 });
  pass(1);
  expect(await accepted()).toEqual({ accepted: false, waitFor: 0 });
  pass(-3 * DAY);
  expect(await accepted()).toEqual({ accepted: false, waitFor: 0 });
});

test("five wrong codes make only their own address wait, then not even the right one counts", async () => {
  const { code, type, pass } = fresh();
  const home = "2001:db8:1:1::1";
  for (let i = 0; i < 4; i++) expect(await type(WRONG, home)).toEqual({ accepted: false, waitFor: 0 });
  // The same home, another address of it.
  expect(await type("", "2001:db8:1:1::2")).toEqual({ accepted: false, waitFor: 60_000 });
  pass(59_000);
  expect(await type(code, home)).toEqual({ accepted: false, waitFor: 1000 });
  expect(await type(code, "2001:db8:1:2::1")).toEqual({ accepted: true, waitFor: 0 });
  pass(1000);
  expect(await type(WRONG, home)).toEqual({ accepted: false, waitFor: 0 });
  expect(await type(code, home)).toEqual({ accepted: true, waitFor: 0 });
});

test("many at once are counted before the pause, and only so many are held open", async () => {
  const { code, send } = fresh();
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  let answered = 0;
  const count = <T>(answer: Promise<T>) => (void answer.then(() => answered++), answer);
  // Five are tries, the rest hears at once that it waits.
  const same = Array.from({ length: 20 }, () => count(send(WRONG)));
  await rest();
  expect(answered).toBe(15);
  const others = Array.from({ length: MOST_SLOW }, (_, i) => count(send(WRONG, `198.51.100.${i}`)));
  await rest();
  expect(answered).toBe(20);
  // Full of strangers, the owner still gets in at once.
  expect((await send(code, "203.0.113.1")).json()).toEqual({ accepted: true, waitFor: 0 });
  vi.advanceTimersByTime(999);
  await rest();
  expect(answered).toBe(20);
  vi.advanceTimersByTime(1);
  await Promise.all([...same, ...others]);
  expect(answered).toBe(20 + MOST_SLOW);
});

test("the setup hears about the machine only after the code, in whole GB that are really there", async () => {
  const { code, send, open } = fresh();
  const page = open();
  expect(await page.call("GET", "/api/setup/info")).toEqual(NO);
  await send(code, undefined, page.cookies);
  const [status, info] = await page.call("GET", "/api/setup/info");
  expect([status, info]).toEqual([200, { hostMemory: expect.any(Number), serverMemory: Math.floor(totalmem() / 2 ** 30 - 1.5), hostCores: cpus().length, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, types: ["Fabric", "Quilt", "NeoForge", "Forge", "Paper", "Purpur", "Vanilla"], versions: offeredVersions() }]);
  const { hostMemory } = info as { hostMemory: number };
  expect(Number.isInteger(hostMemory) && hostMemory * 2 ** 30 <= totalmem() && (hostMemory + 1) * 2 ** 30 > totalmem()).toBe(true);
});

test("with an owner no code is made, what is left of the setup goes, and all of it is refused", async () => {
  const { parts, open, fill } = await filledApp();
  parts.db.exec("INSERT INTO setupCode VALUES (1, zeroblob(32)); INSERT INTO setupBrowsers VALUES (zeroblob(32), 0)");
  expect(startSetup(parts)).toBeNull();
  expect(parts.db.prepare("SELECT (SELECT count(*) FROM setupCode) + (SELECT count(*) FROM setupBrowsers)").pluck().get()).toBe(0);
  const page = open();
  await page.signIn("olivia");
  expect(await page.call("GET", "/api/setup")).toEqual(NO);
  // The form for a new server needs it too, and the settings of one.
  const info = await page.call("GET", "/api/setup/info");
  expect(info[0]).toBe(200);
  await fill.account("nora", { roles: { survival: "admin" } });
  const settings = open();
  await settings.signIn("nora");
  expect(await settings.call("GET", "/api/setup/info")).toEqual(info);
  expect(await page.call("POST", "/api/setup/code", { code: WRONG })).toEqual(NO);
});

test("a wrong code whose pause ends after someone finished the setup is refused as well", async () => {
  const { parts, send } = fresh();
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const late = send(WRONG);
  await rest();
  parts.db.exec("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('a', 'olivia', 'x', 1, 1, 0); INSERT INTO owner VALUES (1, 'a')");
  const { statusCode, body } = await skipPause(late);
  expect([statusCode, JSON.parse(body)]).toEqual(NO);
});

test("only one short text is taken as a code", async () => {
  const { open } = fresh();
  for (const body of [{}, { code: 1 }, { code: ["A"] }, { code: "A".repeat(1001) }, { code: WRONG, accepted: true }, '{"code":"A","__proto__":{}}']) expect(await open().call("POST", "/api/setup/code", body), JSON.stringify(body)).toEqual([400, { error: "invalid" }]);
});

const TOKEN = "a-mark.of-the.bot-token";
const VALUES = { user: "olivia", password: PASSWORD, discordToken: "", eula: true, server: { name: " Survival 2 ", type: "Fabric", version: "26.4.1", memory: 2 } };
type Parts = ReturnType<typeof testParts>;
const folders = ({ config }: Parts) => (existsSync(join(config.dataDir, "servers")) ? readdirSync(join(config.dataDir, "servers")) : []);
/** What the setup writes, by table. */
const written = ({ db }: Parts) => Object.fromEntries(["accounts", "owner", "servers", "eula", "sessions", "knownBrowsers", "activity", "setupCode", "setupBrowsers", "secrets", "bot"].map((table) => [table, db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()]));
/** secrets has the text that shows a wrong key. */
const NOTHING = { accounts: 0, owner: 0, servers: 0, eula: 0, sessions: 0, knownBrowsers: 0, activity: 0, setupCode: 1, setupBrowsers: 1, secrets: 1, bot: 0 };

test("the setup leaves the owner signed in, one server, who accepted the terms and nothing of itself", async () => {
  const { parts, accepted } = fresh();
  const page = await accepted();
  const old = page.cookies.get("specula-setup")!;
  const answer = await page.send("POST", "/api/setup", { ...VALUES, discordToken: TOKEN });
  const id = parts.db.prepare("SELECT account FROM owner").pluck().get() as string;
  expect([answer.statusCode, answer.json()]).toEqual([200, { status: "signedIn", confirmedFor: 600_000, account: { id, name: "olivia", ownPassword: true, admin: true, owner: true, servers: {} } }]);
  expect([...page.cookies.keys()].sort()).toEqual(["specula", "specula-known"]);
  expect((await page.call("GET", "/api/session"))[1]).toMatchObject({ status: "signedIn", account: { id } });

  const { db, secrets } = parts;
  expect(db.prepare("SELECT id, name, type, version, memory, port, createdAt, removedAt FROM servers").all()).toEqual([{ id: "survival-2", name: "Survival 2", type: "Fabric", version: "26.4.1", memory: 2, port: 25565, createdAt: parts.clock(), removedAt: null }]);
  expect(folders(parts)).toEqual(["survival-2"]);
  expect(db.prepare("SELECT * FROM eula").all()).toEqual([{ id: 1, account: id, name: "olivia", acceptedAt: parts.clock() }]);
  expect(secrets.open(db.prepare<[], Buffer>("SELECT sealed FROM secrets WHERE purpose = 'botToken'").pluck().get()!, "botToken")).toBe(TOKEN);
  const { entries } = (await page.call("GET", "/api/activity"))[1] as { entries: { kind: string; by: { name: string }; server: unknown }[] };
  expect(entries.map(({ kind, by, server }) => [kind, by.name, server])).toEqual([["serverAdded", "olivia", { id: "survival-2", name: "Survival 2" }], ["discordTokenSet", "olivia", null], ["setUp", "olivia", null]]);
  expect(written(parts)).toEqual({ ...NOTHING, accounts: 1, owner: 1, servers: 1, eula: 1, sessions: 1, knownBrowsers: 1, activity: 3, setupCode: 0, setupBrowsers: 0, secrets: 2, bot: 1 });
  expect(answer.body + JSON.stringify(entries)).not.toMatch(/a-mark|correct-horse/);

  // Never again, also not with the old cookie, and not when nobody is signed in any more.
  db.exec("DELETE FROM sessions");
  for (const cookies of [page.cookies, new Map([["specula-setup", old]])]) {
    const later = browser(buildApp(parts), cookies);
    expect(await later.call("POST", "/api/setup", VALUES)).toEqual(NO);
    expect(await later.call("GET", "/api/setup")).toEqual(NO);
    expect(await later.call("POST", "/api/setup/code", { code: WRONG })).toEqual(NO);
    expect((await later.send("GET", "/api/setup/info")).statusCode).toBe(401);
  }
  expect((await page.signIn("olivia")).json()).toMatchObject({ status: "signedIn" });
});

test("two at once leave one owner and one server, from one browser and from two", async () => {
  for (const [limits, late] of [[undefined, 429], [openLimits().limits, 403]] as const) {
    for (const same of [true, false]) {
      const { parts, accepted } = fresh(limits && { limits });
      const [one, two] = [await accepted(), await accepted()];
      const answers = await Promise.all([one.send("POST", "/api/setup", VALUES), (same ? one : two).send("POST", "/api/setup", { ...VALUES, user: "other" })]);
      expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([200, late]);
      expect(written(parts)).toMatchObject({ accounts: 1, owner: 1, servers: 1, eula: 1, sessions: 1, setupBrowsers: 0 });
      expect(folders(parts)).toHaveLength(1);
    }
  }
});

test("a cookie that ends while the password is hashed finishes nothing", async () => {
  const { parts, accepted } = fresh();
  const page = await accepted();
  const { hash } = parts.passwords;
  parts.passwords.hash = async (...what) => {
    parts.db.exec("DELETE FROM setupBrowsers");
    return hash(...what);
  };
  expect(await page.call("POST", "/api/setup", VALUES)).toEqual(NO);
  expect(written(parts)).toEqual({ ...NOTHING, setupBrowsers: 0 });
});

test("an error on the way leaves nothing behind, and the setup can be sent again", async () => {
  const { parts, accepted } = fresh();
  const page = await accepted();
  const { add } = parts.log;
  parts.log.add = (by, deed, server) => {
    if (deed.kind === "serverAdded") throw new Error("disk full");
    return add(by, deed, server);
  };
  const { statusCode, headers } = await page.send("POST", "/api/setup", { ...VALUES, discordToken: TOKEN });
  expect([statusCode, headers["set-cookie"]]).toEqual([500, undefined]);
  expect([written(parts), folders(parts)]).toEqual([NOTHING, []]);
  parts.log.add = add;
  expect((await page.send("POST", "/api/setup", VALUES)).statusCode).toBe(200);
});

test("the first server needs its room too, and nothing is left when it has none", async () => {
  const space = { free: 2.5 * 1024 ** 3 - 4096 };
  const disk = createDisk(testFolder(), { every: 5, size: 1, look: async () => ({ bsize: 4096, blocks: 1e9, bavail: space.free / 4096, files: 0, ffree: 0 }) });
  onTestFinished(disk.close);
  disk.begin();
  await disk.looked();
  const { parts, accepted } = fresh({ disk });
  const page = await accepted();
  const hash = vi.spyOn(parts.passwords, "hash");
  expect(await page.call("POST", "/api/setup", VALUES)).toEqual([409, { error: "noRoom", missing: 4096 }]);
  expect([written(parts), folders(parts), hash.mock.calls.length]).toEqual([NOTHING, [], 0]);
  space.free += 4096;
  await expect.poll(disk.free).toBe(space.free);
  expect((await page.call("POST", "/api/setup", VALUES))[0]).toBe(200);
});

test("without the code the setup saves nothing, and what is wrong is refused before scrypt", async () => {
  const { parts, accepted, open } = fresh();
  expect(await open().call("POST", "/api/setup", VALUES)).toEqual(NO);
  const page = await accepted();
  const hash = vi.spyOn(parts.passwords, "hash");
  const server = (some: object) => ({ server: { ...VALUES.server, ...some } });
  const bad: object[] = [
    ...["", "ab", "a".repeat(33), "oli via", "ol\u0456via", "__proto__\0", 1, null].map((user) => ({ user })),
    ...["", "short", "olivia1234", "a".repeat(201), 1, null].map((password) => ({ password })),
    ...["nonsense", "a.b", "a.b.c d", `${"a".repeat(200)}.b.c`, null].map((discordToken) => ({ discordToken })),
    ...[false, "true", 1, null, undefined].map((eula) => ({ eula })),
    ...["", "  ", "x".repeat(33), "a\nb", 1].map((name) => server({ name })),
    ...["Bukkit", "fabric", "__proto__", "constructor", null, 1, ["Fabric"], {}].map((type) => server({ type })),
    ...["LATEST", "26.4.1 ", "1.20.1 ", "1.16.5", "1.8", "25w44a", "https://example.org/a.jar", "__proto__", "constructor", "", null, 26.3, ["26.4.1"], { a: "26.4.1" }].map((version) => server({ version })),
    ...[["Paper", "26.4.1"], ["Vanilla", "1.12.2"], ["__proto__", "constructor"]].map(([type, version]) => server({ type, version })),
    ...[1, 0, -1, 1e9, 2.5, "4", null, Math.floor(totalmem() / 2 ** 30) + 1].map((memory) => server({ memory })),
    ...[{ owner: true }, { id: "a" }, { setup: {} }, { server: null }, { server: [] }, server({ env: {} }), server({ id: "a" })],
  ];
  for (const some of bad) expect([some, await page.call("POST", "/api/setup", { ...VALUES, ...some })]).toEqual([some, [400, { error: "invalid" }]]);
  expect(await page.call("POST", "/api/setup", { ...VALUES, password: "minecraft123" })).toEqual([400, { error: "tooCommon" }]);
  for (const text of [JSON.stringify(VALUES).replace("{", '{"__proto__":{"admin":true},'), "{", "[]", "null"]) expect(await page.call("POST", "/api/setup", text)).toEqual([400, { error: "invalid" }]);
  expect(hash).not.toHaveBeenCalled();
  expect(written(parts)).toEqual(NOTHING);
});

test("a server's name is only ever text, and its id is new, also beside a folder that is there", async () => {
  const folder = testFolder();
  mkdirSync(join(folder, "servers", "b-drop-table-servers"), { recursive: true });
  const { parts, accepted } = fresh({ config: { dataDir: folder } });
  parts.db.exec("INSERT INTO servers (id, name, type, version, memory, createdAt, removedAt) VALUES ('b-drop-table-servers-2', 'Gone', 'Fabric', '1.21.11', 4, 0, 1)");
  const name = "<b>'); DROP TABLE servers;--";
  expect((await (await accepted()).send("POST", "/api/setup", { ...VALUES, server: { ...VALUES.server, name } })).statusCode).toBe(200);
  expect(parts.db.prepare("SELECT id, name FROM servers WHERE removedAt IS NULL").all()).toEqual([{ id: "b-drop-table-servers-3", name }]);
});

test("sign ins of strangers before the setup run no scrypt", async () => {
  const { parts, open } = fresh();
  const work = [vi.spyOn(parts.passwords, "check"), vi.spyOn(parts.passwords, "checkNothing"), vi.spyOn(parts.passwords, "hash")];
  for (const name of ["olivia", "admin", ""]) expect((await open().signIn(name)).body).toBe("null");
  for (const each of work) expect(each).not.toHaveBeenCalled();
});

const runs = ({ db }: Parts) => db.prepare("SELECT type, version, loader, installer FROM servers").all();

test("the setup saves exactly the loader and installer of the table, for every type", async () => {
  for (const type of SERVER_TYPES) {
    const [version] = offeredVersions()[type];
    const { parts, accepted } = fresh();
    expect((await (await accepted()).send("POST", "/api/setup", { ...VALUES, server: { ...VALUES.server, type, version } })).statusCode).toBe(200);
    const { loader, installer } = TABLE[type][version];
    expect(runs(parts)).toEqual([{ type, version, loader, installer }]);
  }
});

test("a line that is not offered any more makes no new server, and a newer loader changes no saved one", async () => {
  const line = TABLE.Fabric["26.4.1"];
  const before = { ...line };
  onTestFinished(() => void Object.assign(line, before));
  const { parts, accepted } = fresh();
  const page = await accepted();
  line.offered = false;
  expect(await page.call("POST", "/api/setup", VALUES)).toEqual([400, { error: "invalid" }]);
  line.offered = true;
  expect((await page.send("POST", "/api/setup", VALUES)).statusCode).toBe(200);
  Object.assign(line, { loader: "9.9.9", installer: "9.9.9" });
  // As after an update of Specula.
  migrate(parts.db, migrations);
  startSetup(parts);
  await browser(buildApp(parts)).signIn("olivia");
  expect(runs(parts)).toEqual([{ type: "Fabric", version: "26.4.1", loader: before.loader, installer: before.installer }]);
});
