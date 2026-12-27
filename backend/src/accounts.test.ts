import { expect, test } from "vitest";
import type { Account } from "../../shared/contract.ts";
import type { ActivityLog } from "./activity.ts";
import { createPasswords, type Passwords } from "./auth/passwords.ts";
import { browser, filledApp, PASSWORD } from "./testAccounts.ts";

const MINUTE = 60_000;

type Page = ReturnType<typeof browser>;

/** The filled app with a clock to move, what the log got, and what happens once the gate let a call in and while scrypt runs. */
async function filled() {
  const time = { now: Date.UTC(2026, 11, 27) };
  const lines: Parameters<ActivityLog["add"]>[] = [];
  const late = { act: () => {}, hash: () => {}, hashed: 0 };
  const real = createPasswords({ N: 16, r: 1, p: 1 });
  const passwords: Passwords = {
    ...real,
    async hash(...given) {
      const hash = await real.hash(...given);
      // Long enough that calls of the same moment overlap.
      await new Promise((resolve) => setTimeout(resolve, 5));
      late.hashed++;
      late.hash();
      return hash;
    },
  };
  const all = await filledApp({ clock: () => time.now, passwords, log: { add: (...line) => void lines.push(line) } });
  all.app.addHook("preHandler", async () => late.act());
  /** A page where someone is signed in. Their sign in is not in lines. */
  const as = async (name: string) => {
    const page = all.open();
    await page.signIn(name);
    lines.length = 0;
    return page;
  };
  return { ...all, time, lines, late, as };
}
const status = async (page: Page) => (await page.send("GET", "/api/session")).json().status;
type Listed = { id: string; current: boolean; usedAt: number }[];
const sessionsOf = async (page: Page) => (await page.send("GET", "/api/sessions")).json() as Listed;

test("everyone sees where they are signed in, this one first, then the last used", async () => {
  const { as, parts, ids, time } = await filled();
  const start = time.now;
  const page = await as("mira");
  parts.sessions.change(({ open }) => {
    open(ids.mira, { address: "192.0.2.10", userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0" });
    time.now += MINUTE;
    open(ids.mira, { address: "2001:db8::7", userAgent: "curl" });
    open(ids.jonas, { address: "192.0.2.99", userAgent: "" });
  });
  time.now += 30_000;
  const answer = await page.send("GET", "/api/sessions");
  const all = { id: expect.stringMatching(/^[\da-f-]{36}$/), browser: null, system: null };
  expect([answer.statusCode, answer.json()]).toEqual([200, [
    { ...all, address: "127.0.0.1", signedInAt: start, usedAt: start + 90_000, current: true },
    { ...all, address: "2001:db8::7", signedInAt: start + MINUTE, usedAt: start + MINUTE, current: false },
    { ...all, address: "192.0.2.10", browser: "Firefox", system: "Linux", signedInAt: start, usedAt: start, current: false },
  ]]);
  // One that is over is not in the list any more.
  time.now += 13 * 24 * 60 * MINUTE;
  await sessionsOf(page);
  time.now += 24 * 60 * MINUTE;
  expect((await sessionsOf(page)).map(({ current }) => current)).toEqual([true]);
});

test("one of the own sessions ends at once, this one and those of others do not", async () => {
  const { as, app, parts, ids, lines } = await filled();
  const [page, phone, stranger] = [await as("mira"), await as("mira"), await as("jonas")];
  const copy = browser(app, new Map(phone.cookies));
  const heard: string[][] = [];
  parts.sessions.onEnd((gone) => heard.push(gone));
  const [own, other] = await sessionsOf(page);
  const [theirs] = await sessionsOf(stranger);
  for (const id of [theirs.id, "nothing", "__proto__", "%00", "'%20OR%201=1"]) expect([id, ...(await page.call("DELETE", `/api/sessions/${id}`))]).toEqual([id, 404, { error: "unknown" }]);
  expect(await page.call("DELETE", `/api/sessions/${own.id}`)).toEqual([400, { error: "invalid" }]);
  expect([heard, lines]).toEqual([[], []]);
  expect(await page.call("DELETE", `/api/sessions/${other.id}`)).toEqual([204, ""]);
  expect(heard).toEqual([[other.id]]);
  expect(await Promise.all([page, copy, stranger].map(status))).toEqual(["signedIn", "signedOut", "signedIn"]);
  expect(lines).toEqual([[expect.objectContaining({ id: ids.mira, name: "mira" }), { kind: "sessionEnded", browser: null, system: null }]]);
  expect(await page.call("DELETE", `/api/sessions/${other.id}`)).toEqual([404, { error: "unknown" }]);
  expect(lines).toHaveLength(1);
});

test("all others end in one step, and without any nothing is in the log", async () => {
  const { as, lines } = await filled();
  const [one, two, stranger, page] = [await as("mira"), await as("mira"), await as("jonas"), await as("mira")];
  expect(await page.call("DELETE", "/api/sessions")).toEqual([204, ""]);
  expect(await Promise.all([one, two, stranger, page].map(status))).toEqual(["signedOut", "signedOut", "signedIn", "signedIn"]);
  expect(lines.map(([by, deed]) => [typeof by === "object" && by.name, deed])).toEqual([["mira", { kind: "otherSessionsEnded" }]]);
  expect(await page.call("DELETE", "/api/sessions")).toEqual([204, ""]);
  expect([lines.length, await status(page)]).toEqual([1, "signedIn"]);
  expect(await one.call("DELETE", "/api/sessions")).toEqual([401, { error: "signedOut" }]);
});

test("a session that ends while its call is on the way changes nothing", async () => {
  const { as, parts, ids, late, lines } = await filled();
  for (const url of ["/api/sessions", "/api/sessions/other"]) {
    const page = await as("mira");
    await as("mira");
    const [own, other] = await sessionsOf(page);
    late.act = () => parts.sessions.change(({ end }) => end({ id: own.id }));
    expect(await page.call("DELETE", url.replace("other", other.id))).toEqual([401, { error: "signedOut" }]);
    late.act = () => {};
    expect([parts.sessions.list(ids.mira).some(({ id }) => id === other.id), lines]).toEqual([true, []]);
  }
});

const NEXT = "another-fine-horse";
const people = async (page: Page) => (await page.send("GET", "/api/accounts")).json() as Account[];
const one = async (page: Page, name: string) => (await people(page)).find((account) => account.name === name);
const add = (page: Page, values: object = {}) => page.call("POST", "/api/accounts", { name: "nils", password: NEXT, admin: false, servers: {}, ...values });

test("an admin sees every account with its rights, without a hash", async () => {
  const { as, ids } = await filled();
  const answer = await (await as("adam")).send("GET", "/api/accounts");
  expect(answer.json()).toEqual([
    { id: ids.olivia, name: "olivia", admin: true, owner: true, ownPassword: false, servers: {} },
    { id: ids.adam, name: "adam", admin: true, ownPassword: false, servers: {} },
    { id: ids.mira, name: "mira", admin: false, ownPassword: false, servers: { survival: "moderator" } },
    { id: ids.jonas, name: "jonas", admin: false, ownPassword: false, servers: { survival: "helper" } },
  ]);
});

test("a new account can sign in and has the roles on servers that are there", async () => {
  const { as, open, parts, ids, lines } = await filled();
  const page = await as("adam");
  expect(await add(page, { servers: { creative: "helper", old: "moderator", invented: "helper", constructor: "helper" } })).toEqual([204, ""]);
  expect(await one(page, "nils")).toEqual({ id: expect.stringMatching(/^[\da-f-]{36}$/), name: "nils", admin: false, ownPassword: false, servers: { creative: "helper" } });
  expect(parts.db.prepare("SELECT server FROM roles WHERE account NOT IN (?, ?)").pluck().all(ids.mira, ids.jonas)).toEqual(["creative"]);
  expect(lines).toEqual([[expect.objectContaining({ id: ids.adam, name: "adam" }), { kind: "accountAdded", account: "nils" }]]);
  expect((await open().signIn("nils", NEXT)).json().account).toMatchObject({ name: "nils", servers: { creative: "helper" } });
  expect(await add(page, { name: "Second.admin", admin: true })).toEqual([204, ""]);
  expect(await one(page, "Second.admin")).toMatchObject({ admin: true });
});

test("a new account that may not be is refused before any work, the reasons in their order", async () => {
  const { as, time, late, lines } = await filled();
  const page = await as("adam");
  const before = await people(page);
  time.now += 11 * MINUTE;
  late.hashed = 0;
  const refused: [object, number, string][] = [
    [{ name: "ab", admin: true }, 400, "invalid"],
    [{ name: "mir\u0430" }, 400, "invalid"],
    [{ name: "<b>nils</b>" }, 400, "invalid"],
    [{ name: "x'; DROP TABLE accounts; --" }, 400, "invalid"],
    [{ name: "" }, 400, "invalid"],
    [{ password: "123456789" }, 400, "invalid"],
    [{ password: "x".repeat(201) }, 400, "invalid"],
    [{ password: "nils12345678", admin: true }, 400, "tooCommon"],
    ...["minecraft123", "Password123!", "1234567890"].map((password): [object, number, string] => [{ password }, 400, "tooCommon"]),
    [{ name: "MIRA", admin: true }, 409, "taken"],
    // Last, so that the page asks for the password only when that would help.
    [{ admin: true }, 403, "confirm"],
    [{ owner: true }, 400, "invalid"],
    [{ id: "x" }, 400, "invalid"],
    [{ role: "owner" }, 400, "invalid"],
    [{ admin: "true" }, 400, "invalid"],
    [{ admin: 1 }, 400, "invalid"],
    [{ admin: undefined }, 400, "invalid"],
    [{ servers: undefined }, 400, "invalid"],
    [{ servers: ["survival"] }, 400, "invalid"],
    [{ servers: { survival: "admin" } }, 400, "invalid"],
    [{ servers: { survival: null } }, 400, "invalid"],
  ];
  for (const [values, status, error] of refused) expect([values, ...(await add(page, values))]).toEqual([values, status, { error }]);
  expect([late.hashed, lines, await people(page)]).toEqual([0, [], before]);
  expect(await add(page)).toEqual([204, ""]);
});

test("the same new name twice at once is one account", async () => {
  const { as, late, lines } = await filled();
  const [page, other] = [await as("adam"), await as("olivia")];
  late.hashed = 0;
  const answers = await Promise.all([add(page, { name: "nils" }), add(other, { name: "NILS" }), add(page, { name: "Nils" })]);
  expect(answers.map(([code]) => code).sort()).toEqual([204, 409, 409]);
  expect([late.hashed, lines.length]).toEqual([3, 1]);
  expect((await people(page)).filter(({ name }) => name.toLowerCase() === "nils")).toHaveLength(1);
});

test("what happens to the admin while scrypt runs counts for a new account", async () => {
  const { as, parts, ids, late, time, lines } = await filled();
  const sql = (text: string) => () => void parts.db.prepare(text).run(ids.adam);
  const during: [() => void, object, number, string][] = [
    [sql("UPDATE accounts SET admin = 0 WHERE id = ?"), {}, 403, "forbidden"],
    [sql("DELETE FROM sessions WHERE account = ?"), {}, 401, "signedOut"],
    [() => (time.now += 11 * MINUTE), { admin: true }, 403, "confirm"],
    [sql("DELETE FROM accounts WHERE id = ?"), {}, 401, "signedOut"],
  ];
  for (const when of ["hash", "act"] as const) {
    for (const [happens, values, status, error] of during) {
      if (!parts.db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(ids.adam)) parts.db.prepare("INSERT INTO accounts VALUES (?, 'adam', ?, 1, 0, 0)").run(ids.adam, await parts.passwords.hash(PASSWORD, "known"));
      sql("UPDATE accounts SET admin = 1 WHERE id = ?")();
      const page = await as("adam");
      late[when] = happens;
      const answer = await add(page, values);
      late[when] = () => {};
      expect([when, ...answer]).toEqual([when, status, { error }]);
    }
  }
  expect([lines, parts.db.prepare("SELECT 1 FROM accounts WHERE name = 'nils'").get()]).toEqual([[], undefined]);
});
