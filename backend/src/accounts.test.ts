import { expect, test, vi } from "vitest";
import type { Account } from "../../shared/contract.ts";
import type { ActivityLog } from "./activity.ts";
import { createLimits, type Limits } from "./auth/limits.ts";
import { createPasswords, type Passwords } from "./auth/passwords.ts";
import { browser, filledApp, PASSWORD, withTwoFactor } from "./testAccounts.ts";

const MINUTE = 60_000;

type Page = ReturnType<typeof browser>;

/** The filled app with a clock to move, what the log got, and what happens once the gate let a call in and while scrypt runs. */
async function filled(given: { limits?: Limits } = {}) {
  const time = { now: Date.UTC(2026, 11, 27) };
  const lines: Parameters<ActivityLog["add"]>[] = [];
  const late = { act: () => {}, hash: () => {}, check: () => {}, hashed: 0 };
  const real = createPasswords({ N: 16, r: 1, p: 1 });
  // Long enough that calls of the same moment overlap. Not for the accounts that are there at the start.
  let pause = 0;
  const slow = async <T>(work: Promise<T>) => {
    const result = await work;
    if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
    return result;
  };
  const passwords: Passwords = {
    ...real,
    async hash(...given) {
      const hash = await slow(real.hash(...given));
      late.hashed++;
      late.hash();
      return hash;
    },
    async check(...given) {
      const right = await slow(real.check(...given));
      late.check();
      return right;
    },
  };
  const all = await filledApp({ clock: () => time.now, passwords, log: { add: (...line) => lines.push(line), kicked() {} }, ...given });
  pause = 5;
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
  const copy = browser(app, new Map(phone.cookies), phone.me());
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
    { id: ids.olivia, name: "olivia", admin: true, owner: true, ownPassword: true, servers: {} },
    { id: ids.adam, name: "adam", admin: true, ownPassword: true, servers: {} },
    { id: ids.mira, name: "mira", admin: false, ownPassword: true, servers: { survival: "moderator" } },
    { id: ids.jonas, name: "jonas", admin: false, ownPassword: true, servers: { survival: "helper" } },
  ]);
});

test("a new account can sign in and has the roles on servers that are there", async () => {
  const { as, open, parts, ids, lines } = await filled();
  const page = await as("adam");
  expect(await add(page, { servers: { creative: "helper", old: "moderator", invented: "helper", constructor: "helper" } })).toEqual([204, ""]);
  expect(await one(page, "nils")).toEqual({ id: expect.stringMatching(/^[\da-f-]{36}$/), name: "nils", admin: false, ownPassword: false, servers: { creative: "helper" } });
  expect(parts.db.prepare("SELECT server FROM roles WHERE account NOT IN (?, ?)").pluck().all(ids.mira, ids.jonas)).toEqual(["creative"]);
  expect(lines).toEqual([[expect.objectContaining({ id: ids.adam, name: "adam" }), { kind: "accountAdded", account: "nils", role: { admin: 0, moderator: 0, helper: 1 } }]]);
  expect((await open().signIn("nils", NEXT)).json().account).toMatchObject({ name: "nils", servers: { creative: "helper" } });
  expect(await add(page, { name: "Second.admin", admin: true, servers: { survival: "helper" } })).toEqual([204, ""]);
  expect(lines.at(-1)![1]).toEqual({ kind: "accountAdded", account: "Second.admin", role: "admin" });
  expect(await add(page, { name: "nobody" })).toEqual([204, ""]);
  expect(lines.at(-1)![1]).toEqual({ kind: "accountAdded", account: "nobody", role: { admin: 0, moderator: 0, helper: 0 } });
  expect(await one(page, "Second.admin")).toMatchObject({ admin: true });
});

test("a new person gets in once they chose an own password, and again after an admin set one", async () => {
  const { as, open, app, ids, lines } = await filled();
  const admin = await as("adam");
  await add(admin, { admin: true });
  const page = open();
  expect((await page.signIn("nils", NEXT)).json().account).toMatchObject({ name: "nils", ownPassword: false });
  lines.length = 0;
  const closed = [403, { error: "mustChangePassword" }];
  const change = (current: string, next: string) => page.call("POST", "/api/session/password", { account: page.me(), current, next });
  const refused = async () => expect([await page.call("GET", "/api/accounts"), await remove(page, ids.mira), await page.call("DELETE", "/api/sessions"), await page.call("POST", "/api/session/confirm", { account: page.me(), password: NEXT })]).toEqual(Array(4).fill(closed));
  await refused();
  // A reload finds the same.
  expect((await page.send("GET", "/api/session")).json()).toMatchObject({ status: "signedIn", account: { ownPassword: false } });
  expect([await change("wrong", "a-third-fine-horse"), await change(NEXT, NEXT), await change(NEXT, "short")]).toEqual([[200, null], [400, { error: "same" }], [400, { error: "invalid" }]]);
  await refused();
  // Only the wrong one is written down.
  expect([lines.map(([, deed]) => deed), (await people(admin)).length]).toEqual([[{ kind: "passwordWrong" }], 5]);
  expect(await change(NEXT, "a-third-fine-horse")).toEqual([200, 10 * MINUTE]);
  // No new sign in is needed.
  expect([(await people(page)).length, await remove(page, ids.mira)]).toEqual([5, [204, ""]]);
  const { id } = (await one(admin, "nils"))!;
  expect(await patch(admin, id, { password: NEXT })).toEqual([204, ""]);
  expect(await page.call("GET", "/api/accounts")).toEqual([401, { error: "signedOut" }]);
  await page.signIn("nils", NEXT);
  await refused();
  const copy = browser(app, new Map(page.cookies), page.me());
  expect([await page.call("DELETE", "/api/session"), await status(copy)]).toEqual([[204, ""], "signedOut"]);
});

test("a new account that may not be is refused before any work, the reasons in their order", async () => {
  const { as, time, late, lines, tries } = await filled();
  const page = await as("adam");
  const before = await people(page);
  time.now += 11 * MINUTE;
  late.hashed = tries.length = 0;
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
    [{}, 403, "confirm"],
    [{ servers: { survival: "helper" } }, 403, "confirm"],
    [{ admin: true }, 403, "confirm"],
    [{ owner: true }, 400, "invalid"],
    [{ admin: true, coOwner: true }, 400, "invalid"],
    [{ id: "x" }, 400, "invalid"],
    [{ role: "owner" }, 400, "invalid"],
    [{ admin: "true" }, 400, "invalid"],
    [{ admin: 1 }, 400, "invalid"],
    [{ admin: undefined }, 400, "invalid"],
    [{ servers: undefined }, 400, "invalid"],
    [{ servers: ["survival"] }, 400, "invalid"],
    [{ servers: { survival: "admin" } }, 403, "confirm"],
    [{ servers: { survival: "owner" } }, 400, "invalid"],
    [{ servers: { survival: null } }, 400, "invalid"],
  ];
  for (const [values, status, error] of refused) expect([values, ...(await add(page, values))]).toEqual([values, status, { error }]);
  expect([late.hashed, tries, lines, await people(page)]).toEqual([0, [], [], before]);
  await page.call("POST", "/api/session/confirm", { account: page.me(), password: PASSWORD });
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
    [() => (time.now += 11 * MINUTE), {}, 403, "confirm"],
    [() => (time.now += 11 * MINUTE), { admin: true }, 403, "confirm"],
    [sql("DELETE FROM accounts WHERE id = ?"), {}, 401, "signedOut"],
  ];
  for (const when of ["hash", "act"] as const) {
    for (const [happens, values, status, error] of during) {
      if (!parts.db.prepare("SELECT 1 FROM accounts WHERE id = ?").get(ids.adam)) parts.db.prepare("INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES (?, 'adam', ?, 1, 1, 0)").run(ids.adam, await parts.passwords.hash(PASSWORD, "known"));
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

const patch = (page: Page, id: string, values: object) => page.call("PATCH", `/api/accounts/${id}`, values);
const remove = (page: Page, id: string) => page.call("DELETE", `/api/accounts/${id}`);
/** All that is stored of an account, and how many sessions it has. */
const stored = ({ parts }: Awaited<ReturnType<typeof filled>>, id: string) => ({
  account: parts.db.prepare("SELECT hash, admin, ownPassword FROM accounts WHERE id = ?").get(id),
  roles: parts.db.prepare("SELECT server, role FROM roles WHERE account = ? ORDER BY server").all(id),
  sessions: parts.sessions.list(id).length,
});

test("a change does only what was sent, ends the sessions and says what it was about", async () => {
  const all = await filled();
  const { as, ids, lines, parts } = all;
  const page = await as("adam");
  const is = async (values: object, expected: object, changed: string[], role: unknown) => {
    const [device, stranger] = [await as("mira"), await as("jonas")];
    const heard: string[][] = [];
    const stop = parts.sessions.onEnd((gone) => heard.push(gone));
    expect(await patch(page, ids.mira, values)).toEqual([204, ""]);
    stop();
    expect([values, await one(page, "mira")]).toEqual([values, { id: ids.mira, name: "mira", ownPassword: true, ...expected }]);
    expect([heard.flat().length, await status(device), await status(stranger), await status(page)]).toEqual([1, "signedOut", "signedIn", "signedIn"]);
    expect(lines).toEqual([[expect.objectContaining({ id: ids.adam }), { kind: "accountChanged", account: "mira", parts: changed, role }]]);
  };
  await is({ servers: { survival: "helper", creative: "moderator", old: "helper", invented: "helper" } }, { admin: false, servers: { survival: "helper", creative: "moderator" } }, ["role", "servers"], { admin: 0, moderator: 1, helper: 1 });
  expect(stored(all, ids.mira).roles).toHaveLength(2);
  await is({ admin: true }, { admin: true, servers: { survival: "helper", creative: "moderator" } }, ["role"], "admin");
  await is({ admin: false, servers: { survival: null } }, { admin: false, servers: { creative: "moderator" } }, ["role"], { admin: 0, moderator: 1, helper: 0 });
  await is({ admin: false, servers: { survival: "helper", creative: null, old: null } }, { admin: false, servers: { survival: "helper" } }, ["servers"], { admin: 0, moderator: 0, helper: 1 });
  await is({ servers: { survival: "moderator" } }, { admin: false, servers: { survival: "moderator" } }, ["role"], { admin: 0, moderator: 1, helper: 0 });
  await is({ servers: { survival: null, creative: null } }, { admin: false, servers: {} }, ["servers"], { admin: 0, moderator: 0, helper: 0 });
});

test("an old form brings back nothing that someone took meanwhile, and only rows that change are written", async () => {
  const all = await filled();
  const { as, ids, parts, late, fill, lines } = all;
  fill.server("skyblock");
  const { db } = parts;
  db.exec("CREATE TEMP TABLE written (what TEXT); CREATE TEMP TRIGGER t1 AFTER INSERT ON roles BEGIN INSERT INTO written VALUES ('+' || new.server); END; CREATE TEMP TRIGGER t2 AFTER UPDATE ON roles BEGIN INSERT INTO written VALUES ('=' || new.server); END; CREATE TEMP TRIGGER t3 AFTER DELETE ON roles BEGIN INSERT INTO written VALUES ('-' || old.server); END; CREATE TEMP TRIGGER t4 AFTER UPDATE OF admin ON accounts BEGIN INSERT INTO written VALUES ('admin'); END;");
  const written = () => db.prepare<[], string>("DELETE FROM written RETURNING what").pluck().all();
  const [page, other] = [await as("adam"), await as("olivia")];
  const roles = () => Object.fromEntries(db.prepare<[string], [string, string]>("SELECT server, role FROM roles WHERE account = ?").raw().all(ids.mira));
  /** What the other admin does before the call comes, once the gate let it in, or while scrypt runs. */
  const meanwhile = async (when: "before" | "act" | "hash", theirs: object, values: object) => {
    db.exec("DELETE FROM roles");
    for (const server of ["survival", "creative"]) db.prepare("INSERT INTO roles VALUES (?, ?, 'moderator')").run(ids.mira, server);
    const change = () => {
      // Their call would run the hooks too.
      const { admin, servers } = theirs as { admin?: boolean; servers?: Record<string, string | null> };
      if (admin !== undefined) db.prepare("UPDATE accounts SET admin = ? WHERE id = ?").run(Number(admin), ids.mira);
      for (const [server, role] of Object.entries(servers ?? {})) {
        if (role) db.prepare("INSERT OR REPLACE INTO roles VALUES (?, ?, ?)").run(ids.mira, server, role);
        else db.prepare("DELETE FROM roles WHERE account = ? AND server = ?").run(ids.mira, server);
      }
      written();
    };
    if (when === "before") change();
    else late[when] = change;
    expect(await patch(page, ids.mira, values)).toEqual([204, ""]);
    late.act = late.hash = () => {};
    return { roles: roles(), written: written() };
  };
  const gone = { servers: { creative: null } };
  for (const when of ["before", "act", "hash"] as const) {
    // Only with a password is there a hash to wait for.
    const password = when === "hash" ? { password: NEXT } : {};
    expect([when, await meanwhile(when, gone, { servers: { survival: "helper" }, ...password })]).toEqual([when, { roles: { survival: "helper" }, written: ["=survival"] }]);
    expect([when, await meanwhile(when, gone, { servers: { skyblock: "helper" }, ...password })]).toEqual([when, { roles: { survival: "moderator", skyblock: "helper" }, written: ["+skyblock"] }]);
    expect([when, await meanwhile(when, { servers: { creative: "helper", skyblock: "moderator" } }, { servers: { survival: null }, ...password })]).toEqual([when, { roles: { creative: "helper", skyblock: "moderator" }, written: ["-survival"] }]);
    expect([when, await meanwhile(when, { servers: { creative: null, survival: null } }, { password: NEXT })]).toEqual([when, { roles: {}, written: [] }]);
    // Both took the same: nothing is left to do.
    expect([when, await meanwhile(when, gone, { ...gone, ...password })]).toEqual([when, { roles: { survival: "moderator" }, written: [] }]);
    db.prepare("UPDATE accounts SET admin = 1 WHERE id = ?").run(ids.mira);
    expect([when, await meanwhile(when, { admin: false }, { servers: { survival: "helper" }, ...password }), (await one(page, "mira"))!.admin]).toEqual([when, { roles: { creative: "moderator", survival: "helper" }, written: ["=survival"] }, false]);
  }
  // Two real calls at once, each about another server.
  await meanwhile("before", {}, {});
  lines.length = 0;
  expect(await Promise.all([patch(page, ids.mira, { servers: { survival: null } }), patch(other, ids.mira, { servers: { creative: "helper" } })])).toEqual([[204, ""], [204, ""]]);
  expect([roles(), written(), lines.length]).toEqual([{ creative: "helper" }, ["-survival", "=creative"], 2]);
});

test("a new password from an admin is not the person's own, and the old one and the known browsers are out", async () => {
  const { as, open, app, ids, parts, lines } = await filled();
  const page = await as("adam");
  const device = await as("mira");
  const known = (each: Page, id: string) => parts.sessions.knownBrowser(each.cookies.get("specula-known")!, id) !== null;
  // A change of anything else leaves both.
  await patch(page, ids.mira, { servers: { survival: null } });
  expect([known(device, ids.mira), await one(page, "mira")]).toMatchObject([true, { ownPassword: true }]);
  lines.length = 0;
  expect(await patch(page, ids.mira, { password: NEXT })).toEqual([204, ""]);
  expect([known(device, ids.mira), known(page, ids.adam), await one(page, "mira"), await one(page, "adam")]).toMatchObject([false, true, { ownPassword: false, servers: {} }, { ownPassword: true }]);
  expect(lines.map(([, deed]) => deed)).toEqual([{ kind: "accountChanged", account: "mira", parts: ["password"] }]);
  expect((await open().signIn("mira")).json()).toBeNull();
  expect((await browser(app).signIn("mira", NEXT)).json().status).toBe("signedIn");
});

test("hashing for an admin does not wait behind strangers and is no wrong try", async () => {
  const { as, ids, parts, tries } = await filled();
  const page = await as("adam");
  const hash = vi.spyOn(parts.passwords, "hash");
  tries.length = 0;
  expect([await add(page), await patch(page, ids.mira, { password: NEXT })]).toEqual([[204, ""], [204, ""]]);
  expect([hash.mock.calls, tries]).toEqual([[[NEXT, "known"], [NEXT, "known"]], Array(2).fill({ who: { account: ids.adam }, outcome: "none" })]);
});

test("an admin sets one password at a time, over all sessions, so nobody else has to wait for it", async () => {
  const { as, ids, late } = await filled({ limits: createLimits(() => performance.now()) });
  const pages = [await as("adam"), await as("adam")];
  const owner = await as("olivia");
  late.hashed = 0;
  const many = Promise.all(Array.from({ length: 14 }, (_, i) => (i % 2 ? add(pages[0], { name: `nils${i}` }) : patch(pages[1], ids.mira, { password: NEXT }))));
  const [added, confirmed] = [await add(owner, { name: "nora" }), await owner.call("POST", "/api/session/confirm", { account: owner.me(), password: PASSWORD })];
  expect([added, confirmed]).toEqual([[204, ""], [200, 10 * MINUTE]]);
  expect(await many).toEqual([[204, ""], ...Array(13).fill([429, { error: "wait", waitFor: 1000 }])]);
  expect(late.hashed).toBe(2);
  // What needs no hash goes on meanwhile, and the next one gets its turn.
  const both = await Promise.all([add(pages[0], { name: "nils" }), patch(pages[1], ids.jonas, { servers: { survival: null } })]);
  expect([...both, await add(pages[1], { name: "nico" })]).toEqual(Array(3).fill([204, ""]));
});

test("setting passwords holds up neither the own password question nor the own sign in, or a copy of a session keeps the owner out", async () => {
  const { as, ids } = await filled({ limits: createLimits(() => performance.now()) });
  const [stolen, desk, phone] = [await as("olivia"), await as("olivia"), await as("olivia")];
  const confirm = () => desk.call("POST", "/api/session/confirm", { account: desk.me(), password: PASSWORD });
  const signIn = async () => [(await phone.signIn("olivia")).statusCode];
  // The second one shows that the first still runs.
  for (const [check, answer] of [[confirm, [200, 10 * MINUTE]], [signIn, [200]]] as const) {
    const set = () => patch(stolen, ids.jonas, { password: NEXT });
    expect(await Promise.all([set(), set(), check()])).toEqual([[204, ""], [429, { error: "wait", waitFor: 1000 }], answer]);
  }
});

test("a change of nothing does nothing and ends nothing", async () => {
  const all = await filled();
  const { as, ids, lines, time, fill } = all;
  // Every object has something of that name.
  fill.server("constructor");
  const page = await as("adam");
  await as("mira");
  // It does not even ask for the password.
  time.now += 11 * MINUTE;
  const before = stored(all, ids.mira);
  for (const values of [{}, { admin: false }, { servers: {} }, { servers: { survival: "moderator" } }, { servers: { creative: null, old: null, invented: null } }, { admin: false, servers: { survival: "moderator", old: "helper", invented: "moderator" } }]) {
    expect([values, ...(await patch(page, ids.mira, values))]).toEqual([values, 204, ""]);
  }
  const olivia = await as("olivia");
  expect(await patch(olivia, ids.adam, { servers: { survival: null, constructor: null, old: "helper" } })).toEqual([204, ""]);
  expect([stored(all, ids.mira), stored(all, ids.adam).roles, lines]).toEqual([before, [], []]);
});

test("giving or raising a role asks for the password, taking or lowering one does not", async () => {
  const all = await filled();
  const { as, ids, parts, fill, time, lines } = all;
  fill.server("skyblock");
  const page = await as("adam");
  const roles = parts.db.prepare<[string], [string, string]>("SELECT server, role FROM roles WHERE account = ? ORDER BY server").raw();
  /** From a moderator on survival and a helper on creative, 11 minutes after the password. */
  const change = async (values: object) => {
    parts.db.exec("DELETE FROM roles");
    for (const [server, role] of [["survival", "moderator"], ["creative", "helper"]]) parts.db.prepare("INSERT INTO roles VALUES (?, ?, ?)").run(ids.mira, server, role);
    lines.length = 0;
    const [status] = await patch(page, ids.mira, values);
    return [status, Object.fromEntries(roles.all(ids.mira)), lines.length];
  };
  const start = { survival: "moderator", creative: "helper" };
  time.now += 11 * MINUTE;
  const raises = [{ skyblock: "helper" }, { skyblock: "moderator" }, { creative: "moderator" }, { survival: "helper", creative: "moderator" }, { survival: null, skyblock: "helper" }, { creative: "moderator", old: "helper", invented: null }];
  for (const servers of raises) for (const more of [{}, { admin: false }]) expect([servers, ...(await change({ servers, ...more }))]).toEqual([servers, 403, start, 0]);
  const works: [object, object][] = [
    [{ survival: "helper" }, { survival: "helper", creative: "helper" }],
    [{ survival: null }, { creative: "helper" }],
    [{ survival: "helper", creative: null }, { survival: "helper" }],
    // One that is gone gets nothing, so it asks for nothing.
    [{ creative: null, old: "moderator", invented: "helper", constructor: "moderator" }, { survival: "moderator" }],
  ];
  for (const [servers, after] of works) expect([servers, ...(await change({ servers }))]).toEqual([servers, 204, after, 1]);
  expect(await change({ servers: { ...start, old: "moderator" } })).toEqual([204, start, 0]);
  await page.call("POST", "/api/session/confirm", { account: page.me(), password: PASSWORD });
  expect(await change({ servers: { survival: null, creative: "moderator" } })).toEqual([204, { creative: "moderator" }, 1]);
});

test("a role that was taken since the form was opened is given again only with the password", async () => {
  const { as, ids, parts, late, time, lines } = await filled();
  const [page, other] = [await as("adam"), await as("olivia")];
  const role = parts.db.prepare("SELECT role FROM roles WHERE account = ?").pluck();
  time.now += 11 * MINUTE;
  lines.length = 0;
  const keep = { servers: { survival: "moderator" } };
  expect(await patch(page, ids.mira, keep)).toEqual([204, ""]);
  // Once the gate let the call in.
  late.act = () => void parts.db.prepare("UPDATE roles SET role = 'helper' WHERE account = ?").run(ids.mira);
  expect(await patch(page, ids.mira, keep)).toEqual([403, { error: "confirm" }]);
  late.act = () => {};
  expect([role.get(ids.mira), lines]).toEqual(["helper", []]);
  // Two at once: whichever is first, it is never given back.
  parts.db.prepare("UPDATE roles SET role = 'moderator' WHERE account = ?").run(ids.mira);
  const [taken, kept] = await Promise.all([patch(other, ids.mira, { servers: { survival: null } }), patch(page, ids.mira, keep)]);
  expect([taken, [204, 403].includes(kept[0]), role.get(ids.mira)]).toEqual([[204, ""], true, undefined]);
});

test("an admin keeps the Minecraft name when only the password or a role changes, and loses it with that right", async () => {
  const { as, ids, parts, fill } = await filled();
  const second = await fill.account("second", { admin: true });
  parts.db.prepare("UPDATE accounts SET minecraftName = 'Nachtfalter', minecraftUuid = ? WHERE id = ?").run(second, second);
  const page = await as("adam");
  for (const values of [{ password: NEXT }, { servers: { survival: "helper" } }, { servers: { survival: null }, password: NEXT }]) {
    expect([values, await patch(page, second, values), await one(page, "second")]).toMatchObject([values, [204, ""], { admin: true, minecraftName: "Nachtfalter" }]);
  }
  expect([await patch(page, second, { admin: false }), await patch(page, ids.mira, { password: NEXT })]).toEqual([[204, ""], [204, ""]]);
  expect(await one(page, "second")).not.toHaveProperty("minecraftName");
});

test("a role taken from someone who was just made an admin does not come back with the end of that right", async () => {
  const all = await filled();
  const { as, ids, lines, time } = all;
  const page = await as("adam");
  await patch(await as("olivia"), ids.mira, { admin: true });
  lines.length = 0;
  expect(await patch(page, ids.mira, { servers: { survival: null } })).toEqual([204, ""]);
  expect(await patch(page, ids.mira, { servers: { creative: "helper" }, password: NEXT })).toEqual([204, ""]);
  expect(lines.map(([, deed]) => deed)).toEqual([["servers"], ["servers", "password"]].map((parts) => ({ kind: "accountChanged", account: "mira", parts, role: "admin" })));
  // It changes an admin.
  time.now += 11 * MINUTE;
  expect(await patch(page, ids.mira, { servers: { creative: null } })).toEqual([403, { error: "confirm" }]);
  await page.call("POST", "/api/session/confirm", { account: page.me(), password: PASSWORD });
  await patch(page, ids.mira, { admin: false });
  expect(await one(page, "mira")).toMatchObject({ admin: false, servers: { creative: "helper" } });
  expect(stored(all, ids.mira).roles).toEqual([{ server: "creative", role: "helper" }]);
});

test("making someone admin of a server asks for the password, taking or lowering that does not and signs them out", async () => {
  const all = await filled();
  const { as, ids, lines, time } = all;
  const page = await as("adam");
  const roles = () => Object.fromEntries((stored(all, ids.mira).roles as { server: string; role: string }[]).map(({ server, role }) => [server, role]));
  const role = (admin: number, moderator: number, helper: number) => ({ admin, moderator, helper });
  /** The password was typed 11 minutes ago, or just now. */
  const step = async (servers: object, typed: boolean) => {
    if (typed) await page.call("POST", "/api/session/confirm", { account: page.me(), password: PASSWORD });
    const device = await as("mira");
    const [code] = await patch(page, ids.mira, { servers });
    return [code, roles(), await status(device), lines.map(([, deed]) => (deed as { role?: object }).role)];
  };
  time.now += 11 * MINUTE;
  const before = { survival: "moderator" };
  for (const servers of [{ survival: "admin" }, { creative: "admin" }, { survival: null, creative: "admin" }]) expect([servers, ...(await step(servers, false))]).toEqual([servers, 403, before, "signedIn", []]);
  expect(await step({ survival: "admin" }, true)).toEqual([204, { survival: "admin" }, "signedOut", [role(1, 0, 0)]]);
  // An admin of one server is no overall admin: nothing here works for them, also not for themselves.
  const mira = await as("mira");
  expect([await mira.call("GET", "/api/accounts"), await patch(mira, ids.mira, { servers: { creative: "admin" } }), await patch(mira, ids.jonas, { servers: { survival: "moderator" } }), await add(mira), await remove(mira, ids.jonas), await handOver(await as("olivia"), ids.mira)]).toEqual(Array(6).fill([403, { error: "forbidden" }]));
  time.now += 11 * MINUTE;
  expect(await step({ creative: "admin" }, false)).toEqual([403, { survival: "admin" }, "signedIn", []]);
  expect(await step({ survival: "moderator" }, false)).toEqual([204, { survival: "moderator" }, "signedOut", [role(0, 1, 0)]]);
  await step({ survival: "admin" }, true);
  time.now += 11 * MINUTE;
  expect(await step({ survival: null }, false)).toEqual([204, {}, "signedOut", [role(0, 0, 0)]]);
  await page.call("POST", "/api/session/confirm", { account: page.me(), password: PASSWORD });
  expect(await add(page, { servers: { survival: "admin", creative: "helper", old: "admin" } })).toEqual([204, ""]);
  expect([await one(page, "nils"), lines.at(-1)![1]]).toMatchObject([{ admin: false, servers: { survival: "admin", creative: "helper" } }, { kind: "accountAdded", role: role(1, 0, 1) }]);
  time.now += 11 * MINUTE;
  expect(await remove(page, (await one(page, "nils"))!.id)).toEqual([204, ""]);
});

test("an admin role on a server that is taken while scrypt runs does not come back with the write", async () => {
  const all = await filled();
  const { as, ids, parts, late, lines, time } = all;
  const page = await as("adam");
  const now = (role: string | null) => {
    parts.db.exec("DELETE FROM roles");
    if (role) parts.db.prepare("INSERT INTO roles VALUES (?, 'survival', ?)").run(ids.mira, role);
  };
  const during = async (values: object, happens: () => void) => {
    now("admin");
    lines.length = 0;
    late.hash = happens;
    const [code] = await patch(page, ids.mira, { password: NEXT, ...values });
    late.hash = () => {};
    return [code, stored(all, ids.mira).roles, lines.length];
  };
  expect(await during({}, () => now(null))).toEqual([204, [], 1]);
  expect(await during({}, () => now("helper"))).toEqual([204, [{ server: "survival", role: "helper" }], 1]);
  // The form says admin as before, but by now that would give it again, and the password is too old.
  time.now += 9 * MINUTE;
  const old = () => {
    time.now += 2 * MINUTE;
    now(null);
  };
  expect(await during({ servers: { survival: "admin" } }, old)).toEqual([403, [], 0]);
});

test("what may not be changed stays, the reasons in their order", async () => {
  const all = await filled();
  const { as, ids, fill, time, late, lines, tries } = all;
  const second = await fill.account("second", { admin: true });
  const page = await as("adam");
  const everyone = [...Object.values(ids), second];
  const before = everyone.map((id) => stored(all, id));
  time.now += 11 * MINUTE;
  late.hashed = tries.length = 0;
  const refused: [string, object, number, string][] = [
    ["nobody", { password: "short" }, 404, "unknown"],
    ["__proto__", { admin: true }, 404, "unknown"],
    ["%00", { admin: true }, 404, "unknown"],
    ["'%20OR%201=1%20--", { admin: true }, 404, "unknown"],
    [ids.adam, { admin: false }, 403, "forbidden"],
    [ids.adam, { password: "short" }, 403, "forbidden"],
    [ids.olivia, { admin: false }, 403, "forbidden"],
    [ids.olivia, { password: NEXT }, 403, "forbidden"],
    [ids.olivia, {}, 403, "forbidden"],
    [second, { password: "short" }, 400, "invalid"],
    [ids.mira, { password: "Minecraft123", admin: true }, 400, "tooCommon"],
    [ids.mira, { password: "mira123456789" }, 400, "tooCommon"],
    // Last. It makes an admin, takes that away, sets a password or gives a role.
    [ids.mira, { password: NEXT }, 403, "confirm"],
    [ids.jonas, { password: NEXT, admin: false, servers: {} }, 403, "confirm"],
    [ids.mira, { admin: true }, 403, "confirm"],
    [second, { admin: false }, 403, "confirm"],
    [second, { password: NEXT }, 403, "confirm"],
    [ids.jonas, { servers: { survival: "moderator" } }, 403, "confirm"],
    [ids.jonas, { servers: { survival: "admin" } }, 403, "confirm"],
    [ids.mira, { owner: true }, 400, "invalid"],
    [second, { coOwner: true }, 400, "invalid"],
    [second, { coOwner: false }, 400, "invalid"],
    [ids.mira, { id: ids.olivia }, 400, "invalid"],
    [ids.mira, { role: "admin" }, 400, "invalid"],
    [ids.mira, { name: "other" }, 400, "invalid"],
    [ids.mira, { ownPassword: true }, 400, "invalid"],
    [ids.mira, { admin: "true" }, 400, "invalid"],
    [ids.mira, { admin: null }, 400, "invalid"],
    [ids.mira, { password: null }, 400, "invalid"],
    ...[null, [], "survival", { survival: "owner" }, { survival: "" }, { survival: "null" }, { survival: 0 }, { survival: false }, { survival: [null] }, { creative: "helper", survival: {} }].map((servers): [string, object, number, string] => [ids.mira, { servers }, 400, "invalid"]),
  ];
  for (const [id, values, code, error] of refused) expect([id, values, ...(await patch(page, id, values))]).toEqual([id, values, code, { error }]);
  expect([everyone.map((id) => stored(all, id)), lines, late.hashed, tries]).toEqual([before.map((each, i) => (everyone[i] === ids.adam ? { ...each, sessions: 1 } : each)), [], 0, []]);
  // Taking a role works without the password, the rest once it was typed.
  expect(await patch(page, ids.jonas, { servers: { survival: null } })).toEqual([204, ""]);
  await page.call("POST", "/api/session/confirm", { account: page.me(), password: PASSWORD });
  expect([await patch(page, ids.mira, { password: NEXT }), await patch(page, second, { admin: false })]).toEqual([[204, ""], [204, ""]]);
});

test("what happens while scrypt runs counts for a change: other rights, a new owner, a removed account, a removed server", async () => {
  const all = await filled();
  const { as, ids, parts, late, fill, time } = all;
  const sql = (text: string) => () => void parts.db.exec(text);
  const during = async (happens: () => unknown, id: string, values: object) => {
    const page = await as("olivia");
    late.hash = () => void happens();
    const answer = await patch(page, id, values);
    late.hash = () => {};
    return answer;
  };
  // An old form with only a password does not give a right back.
  parts.db.prepare("UPDATE accounts SET admin = 1 WHERE id = ?").run(ids.mira);
  expect(await during(sql("UPDATE accounts SET admin = 0; DELETE FROM roles"), ids.mira, { password: NEXT })).toEqual([204, ""]);
  expect(await one(await as("olivia"), "mira")).toMatchObject({ admin: false, servers: {} });
  expect(await during(sql("UPDATE servers SET removedAt = 1 WHERE id = 'creative'"), ids.mira, { password: NEXT, servers: { creative: "helper", survival: "helper" } })).toEqual([204, ""]);
  expect(stored(all, ids.mira).roles).toEqual([{ server: "survival", role: "helper" }]);
  parts.db.prepare("UPDATE accounts SET admin = 1 WHERE id = ?").run(ids.adam);
  const { hash } = stored(all, ids.adam).account as { hash: string };
  const handOver = () => parts.db.prepare("UPDATE owner SET account = ?").run(ids.adam);
  parts.db.prepare("UPDATE accounts SET admin = 1 WHERE id = ?").run(ids.olivia);
  expect(await during(handOver, ids.adam, { password: NEXT })).toEqual([403, { error: "forbidden" }]);
  expect(stored(all, ids.adam).account).toMatchObject({ hash });
  parts.db.prepare("UPDATE owner SET account = ?").run(ids.olivia);
  expect(await during(() => parts.sessions.change(({ end }) => end({ account: ids.olivia })), ids.adam, { password: NEXT })).toEqual([401, { error: "signedOut" }]);
  expect(await during(() => (time.now += 11 * MINUTE), ids.jonas, { password: NEXT })).toEqual([403, { error: "confirm" }]);
  expect(await during(() => parts.db.prepare("DELETE FROM accounts WHERE id = ?").run(ids.jonas), ids.jonas, { password: NEXT })).toEqual([404, { error: "unknown" }]);
  // The next one with that name is someone else.
  await fill.account("jonas");
  expect(await patch(await as("olivia"), ids.jonas, { admin: false })).toEqual([404, { error: "unknown" }]);
  expect(stored(all, ids.adam).account).toMatchObject({ hash });
});

test("an admin who loses the right while the call is on the way changes nothing", async () => {
  const all = await filled();
  const { as, ids, parts, late, lines } = all;
  const before = stored(all, ids.mira);
  const calls: ((page: Page) => Promise<[number, never]>)[] = [(page) => patch(page, ids.mira, { servers: { survival: null } }), (page) => remove(page, ids.mira)];
  for (const call of calls) {
    const page = await as("adam");
    late.act = () => void parts.db.prepare("UPDATE accounts SET admin = 0 WHERE id = ?").run(ids.adam);
    expect(await call(page)).toEqual([403, { error: "forbidden" }]);
    late.act = () => {};
    parts.db.prepare("UPDATE accounts SET admin = 1 WHERE id = ?").run(ids.adam);
  }
  expect([stored(all, ids.mira), lines]).toEqual([before, []]);
});

test("a removed account is out at once, and its id and name open nothing", async () => {
  const all = await filled();
  const { as, open, ids, parts, lines } = all;
  const page = await as("adam");
  const device = await as("mira");
  const heard: string[][] = [];
  parts.sessions.onEnd((gone) => heard.push(gone));
  expect(await remove(page, ids.mira)).toEqual([204, ""]);
  expect([heard.flat().length, await status(device), await status(page)]).toEqual([1, "signedOut", "signedIn"]);
  expect(lines).toEqual([[expect.objectContaining({ id: ids.adam }), { kind: "accountRemoved", account: "mira" }]]);
  expect(stored(all, ids.mira)).toEqual({ account: undefined, roles: [], sessions: 0 });
  expect((await open().signIn("mira")).json()).toBeNull();
  // The name is free again, the old id is nobody.
  expect(await add(page, { name: "mira" })).toEqual([204, ""]);
  expect([await remove(page, ids.mira), await patch(page, ids.mira, { password: NEXT })]).toEqual([[404, { error: "unknown" }], [404, { error: "unknown" }]]);
  expect(await one(page, "mira")).toMatchObject({ admin: false, servers: {} });
});

test("nobody removes the owner or themselves, and an admin only right after the password", async () => {
  const { as, ids, fill, time, lines } = await filled();
  const second = await fill.account("second", { admin: true });
  const page = await as("adam");
  const names = async () => (await people(page)).map(({ name }) => name);
  const before = await names();
  time.now += 11 * MINUTE;
  for (const [id, code, error] of [[ids.adam, 403, "forbidden"], [ids.olivia, 403, "forbidden"], ["nobody", 404, "unknown"], ["constructor", 404, "unknown"], [second, 403, "confirm"]] as const) {
    expect([id, ...(await remove(page, id))]).toEqual([id, code, { error }]);
  }
  expect([await names(), lines]).toEqual([before, []]);
  // Someone who is no admin goes without it.
  expect(await remove(page, ids.jonas)).toEqual([204, ""]);
  await page.call("POST", "/api/session/confirm", { account: page.me(), password: PASSWORD });
  expect([await remove(page, second), await names()]).toEqual([[204, ""], ["olivia", "adam", "mira"]]);
});

const handOver = (page: Page, id: string, password = PASSWORD) => page.call("POST", "/api/owner", { id, password });
/** Gives the role of another owner, or takes it. */
const ownersCall = (page: Page, what: "" | "/take", id: string, password = PASSWORD) => page.call("POST", `/api/owners${what}`, { id, password });
const giveUp = (page: Page, password = PASSWORD) => page.call("POST", "/api/owners/giveUp", { account: page.me(), password });
/** The filled app and who the owners are. */
async function handing() {
  const all = await filled();
  const sql = (text: string, ...values: unknown[]) => all.parts.db.prepare(text).run(...values);
  const owners = () => all.parts.db.prepare("SELECT account FROM owner").pluck().all();
  return { ...all, sql, owners };
}

test("the main owner makes an admin the main owner and stays an owner, both go on without signing in again", async () => {
  const { as, ids, lines, tries, owners, parts, time } = await handing();
  const marks = () => parts.db.prepare("SELECT name, admin FROM accounts WHERE id IN (?, ?) ORDER BY name").raw().all(ids.adam, ids.olivia);
  // Whatever the main owner's was before.
  expect(marks()).toEqual([["adam", 1], ["olivia", 0]]);
  const [adam, olivia] = [await as("adam"), await as("olivia")];
  time.now += 11 * MINUTE;
  tries.length = 0;
  expect(await handOver(olivia, ids.adam)).toEqual([200, 10 * MINUTE]);
  expect([owners(), marks()]).toEqual([[ids.adam], [["adam", 1], ["olivia", 1]]]);
  expect([await one(adam, "adam"), await one(olivia, "olivia")]).toEqual([
    { id: ids.adam, name: "adam", admin: true, owner: true, ownPassword: true, servers: {} },
    { id: ids.olivia, name: "olivia", admin: true, coOwner: true, ownPassword: true, servers: {} },
  ]);
  expect(lines).toEqual([[expect.objectContaining({ id: ids.olivia }), { kind: "handedOver", account: "adam" }]]);
  expect(tries).toEqual([{ who: { session: expect.any(String), account: ids.olivia }, outcome: "finished" }]);
  // The last one is an owner below them now.
  expect(await handOver(olivia, ids.adam)).toEqual([403, { error: "forbidden" }]);
  expect(await remove(olivia, ids.adam)).toEqual([403, { error: "forbidden" }]);
  await adam.call("POST", "/api/session/confirm", { account: adam.me(), password: PASSWORD });
  expect(await patch(adam, ids.olivia, { admin: false })).toEqual([403, { error: "forbidden" }]);
  expect([await status(olivia), await ownersCall(adam, "/take", ids.olivia), await status(olivia)]).toEqual(["signedIn", [200, 10 * MINUTE], "signedOut"]);
  expect(await patch(adam, ids.olivia, { admin: false })).toEqual([204, ""]);
});

test("only the owner hands over, to an admin with an own password, and with the right one", async () => {
  const { as, ids, fill, lines, tries, owners } = await handing();
  const second = await fill.account("second", { admin: true, ownPassword: false });
  const page = await as("olivia");
  tries.length = 0;
  for (const [id, password, status, answer] of [
    [ids.adam, "wrong", 200, null],
    [ids.adam, "", 200, null],
    [ids.mira, PASSWORD, 403, { error: "forbidden" }],
    [ids.olivia, PASSWORD, 403, { error: "forbidden" }],
    ["nobody", PASSWORD, 404, { error: "unknown" }],
    ["__proto__", PASSWORD, 404, { error: "unknown" }],
    // Whatever password came with it.
    [second, PASSWORD, 409, { error: "notOwnPassword" }],
    [second, "wrong", 409, { error: "notOwnPassword" }],
  ] as const) expect([id, password, ...(await handOver(page, id, password))]).toEqual([id, password, status, answer]);
  for (const body of [{ id: ids.adam }, { password: PASSWORD }, { id: ids.adam, password: PASSWORD, owner: true }, { id: [ids.adam], password: PASSWORD }, { id: null, password: PASSWORD }]) expect([body, ...(await page.call("POST", "/api/owner", body))]).toEqual([body, 400, { error: "invalid" }]);
  // Only what got to the password counts as a try.
  expect(tries.map(({ outcome }) => outcome)).toEqual(["wrong", "wrong"]);
  for (const name of ["adam", "mira", "jonas"]) expect([name, ...(await handOver(await as(name), ids.adam))]).toEqual([name, 403, { error: "forbidden" }]);
  expect([owners(), lines]).toEqual([[ids.olivia], []]);
});

test("a password that was not really changed is still not an own one", async () => {
  const { as, ids, fill, owners } = await handing();
  const second = await fill.account("second", { admin: true, ownPassword: false });
  const [page, other] = [await as("olivia"), await as("second")];
  const change = (next: string) => other.call("POST", "/api/session/password", { account: other.me(), current: PASSWORD, next });
  expect(await change(PASSWORD)).toEqual([400, { error: "same" }]);
  expect(await handOver(page, second)).toEqual([409, { error: "notOwnPassword" }]);
  expect(owners()).toEqual([ids.olivia]);
  expect(await change(NEXT)).toEqual([200, 10 * MINUTE]);
  expect([await handOver(page, second), owners()]).toEqual([[200, 10 * MINUTE], [second]]);
});

test("what happens while scrypt runs counts for a hand over, and the password is not confirmed by one that failed", async () => {
  const { as, ids, sql, late, lines, owners, parts } = await handing();
  const otherHash = parts.db.prepare("SELECT hash FROM accounts WHERE id = ?").pluck().get(ids.mira);
  const during: [() => unknown, number, unknown][] = [
    [() => sql("UPDATE accounts SET ownPassword = 0 WHERE id = ?", ids.adam), 409, { error: "notOwnPassword" }],
    [() => sql("UPDATE accounts SET admin = 0 WHERE id = ?", ids.adam), 403, { error: "forbidden" }],
    [() => sql("UPDATE owner SET account = ?", ids.adam), 403, { error: "forbidden" }],
    [() => sql("UPDATE accounts SET hash = ? WHERE id = ?", otherHash, ids.olivia), 200, null],
    [() => parts.sessions.change(({ end }) => end({ account: ids.olivia })), 401, { error: "signedOut" }],
    [() => sql("DELETE FROM accounts WHERE id = ?", ids.adam), 404, { error: "unknown" }],
  ];
  for (const [happens, status, answer] of during) {
    sql("UPDATE accounts SET ownPassword = 1, admin = 1 WHERE id = ?", ids.adam);
    sql("UPDATE owner SET account = ?", ids.olivia);
    const page = await as("olivia");
    sql("UPDATE sessions SET confirmedAt = 0");
    late.check = () => void happens();
    const got = await handOver(page, ids.adam);
    late.check = () => {};
    expect([String(happens), ...got]).toEqual([String(happens), status, answer]);
    expect(parts.db.prepare("SELECT max(confirmedAt) FROM sessions").pluck().get() ?? 0).toBe(0);
  }
  expect([owners(), lines]).toEqual([[ids.olivia], []]);
});

test("two hand overs at once leave one owner", async () => {
  const { as, ids, fill, lines, owners } = await handing();
  const second = await fill.account("second", { admin: true });
  const [page, other] = [await as("olivia"), await as("olivia")];
  const answers = await Promise.all([handOver(page, ids.adam), handOver(other, second), handOver(page, ids.adam)]);
  expect(answers.map(([code]) => code)).toEqual([200, 403, 403]);
  expect([owners(), lines.length]).toEqual([[ids.adam], 1]);
});

/** The filled app with cora, another owner, and second, an overall admin. */
async function withOwners() {
  const all = await handing();
  const cora = await all.fill.account("cora", { coOwner: true });
  const second = await all.fill.account("second", { admin: true });
  /** Everything a refused call has to leave alone. */
  const everything = () => ["accounts", "owner", "roles", "twoFactor", "sessions"].map((table) => all.parts.db.prepare(`SELECT * FROM ${table}`).raw().all());
  const others = () => all.parts.db.prepare("SELECT name FROM accounts WHERE coOwner = 1 ORDER BY name").pluck().all();
  return { ...all, ids: { ...all.ids, cora, second }, everything, others };
}

test("who may do what to whom: every call on accounts by a main owner, another owner, an overall admin and an admin of a server", async () => {
  const calls: Record<string, (page: Page, id: string) => Promise<[number, never]>> = {
    password: (page, id) => patch(page, id, { password: NEXT }),
    role: (page, id) => patch(page, id, { servers: { creative: "helper" } }),
    makeAdmin: (page, id) => patch(page, id, { admin: true, servers: { creative: "helper" } }),
    takeAdmin: (page, id) => patch(page, id, { admin: false }),
    remove,
    twoFactor: (page, id) => page.call("DELETE", `/api/accounts/${id}/two-factor`),
    handOver,
    give: (page, id) => ownersCall(page, "", id),
    take: (page, id) => ownersCall(page, "/take", id),
  };
  const manage = ["password", "role", "makeAdmin", "takeAdmin", "remove", "twoFactor"];
  /** What works, everything else is forbidden. */
  const works: Record<string, Record<string, string[]>> = {
    olivia: { olivia: [], carl: Object.keys(calls).filter((name) => name !== "takeAdmin"), second: Object.keys(calls), self: [] },
    cora: { olivia: [], carl: [], second: manage, self: [] },
    adam: { olivia: [], carl: [], second: manage, self: [] },
    nora: { olivia: [], carl: [], second: [], self: [] },
  };
  for (const [who, targets] of Object.entries(works)) {
    const all = await withOwners();
    const { as, fill, parts, everything, sql } = all;
    await fill.account("nora", { roles: { survival: "admin" } });
    const ids: Record<string, string> = { ...all.ids, carl: await fill.account("carl", { coOwner: true }) };
    ids.self = parts.db.prepare<[string], string>("SELECT id FROM accounts WHERE name = ?").pluck().get(who)!;
    const page = await as(who);
    for (const [target, allowed] of Object.entries(targets)) {
      for (const [name, call] of Object.entries(calls)) {
        // After the sign in, or it would need the code.
        if (ids[target] !== ids.self) sql("INSERT INTO twoFactor VALUES (?, 0)", ids[target]);
        const before = JSON.stringify(everything());
        const [status, answer] = await call(page, ids[target]);
        const ok = allowed.includes(name);
        expect([who, name, target, status < 300]).toEqual([who, name, target, ok]);
        if (!ok) expect([answer, JSON.stringify(everything())]).toEqual([{ error: "forbidden" }, before]);
        await back(all, ids, who);
      }
    }
  }
});

/** Puts the accounts back as they were made. who keeps their password. */
async function back({ sql, parts }: Awaited<ReturnType<typeof withOwners>>, ids: Record<string, string>, who: string) {
  const hash = parts.db.prepare("SELECT hash FROM accounts WHERE id = ?").pluck().get(ids[who] ?? ids.self);
  sql("UPDATE owner SET account = ?", ids.olivia);
  sql("DELETE FROM twoFactor");
  sql("DELETE FROM roles WHERE server = 'creative'");
  for (const [name, coOwner] of [["second", 0], ["carl", 1], ["cora", 1], ["olivia", 0]] as const) {
    if (ids[name]) sql("INSERT INTO accounts (id, name, hash, admin, coOwner, ownPassword, createdAt) VALUES (?, ?, ?, 1, ?, 1, 0) ON CONFLICT (id) DO UPDATE SET hash = excluded.hash, admin = 1, coOwner = excluded.coOwner, ownPassword = 1", ids[name], name, hash, coOwner);
  }
}

test("the main owner makes an admin another owner and takes it again, each time they are signed out and it is in the log", async () => {
  const { as, open, ids, lines, time, others, owners } = await withOwners();
  const [olivia, second] = [await as("olivia"), await as("second")];
  const admins = await (await as("adam")).listen();
  const stream = await second.listen();
  const before = admins.heard().length;
  // The password comes with the call, however long ago the last one was typed.
  time.now += 11 * MINUTE;
  expect(await ownersCall(olivia, "", ids.second)).toEqual([200, 10 * MINUTE]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect([others(), owners(), await status(second), stream.heard().at(-1), stream.over()]).toEqual([["cora", "second"], [ids.olivia], "signedOut", { type: "ended" }, true]);
  expect(admins.heard().slice(before)).toEqual([{ type: "accounts" }]);
  expect((await open().signIn("second")).json().account).toEqual({ id: ids.second, name: "second", admin: true, coOwner: true, ownPassword: true, servers: {} });
  // Someone who is one already: nothing happens, nobody is signed out.
  const again = await as("second");
  expect([await ownersCall(olivia, "", ids.second), await status(again), lines]).toEqual([[200, 10 * MINUTE], "signedIn", []]);
  expect(await ownersCall(olivia, "/take", ids.second)).toEqual([200, 10 * MINUTE]);
  expect([others(), await status(again), await one(olivia, "second")]).toEqual([["cora"], "signedOut", { id: ids.second, name: "second", admin: true, ownPassword: true, servers: {} }]);
  expect(await ownersCall(olivia, "/take", ids.second)).toEqual([200, 10 * MINUTE]);
  expect(lines).toEqual([[expect.objectContaining({ id: ids.olivia }), { kind: "ownerTaken", account: "second" }]]);
  await ownersCall(olivia, "", ids.second);
  expect(lines.at(-1)).toEqual([expect.objectContaining({ id: ids.olivia }), { kind: "ownerGiven", account: "second" }]);
  // Whoever set their password: it can be taken, but not given.
  await patch(olivia, ids.second, { password: NEXT });
  expect([await ownersCall(olivia, "/take", ids.second), await ownersCall(olivia, "", ids.second)]).toEqual([[200, 10 * MINUTE], [409, { error: "notOwnPassword" }]]);
});

test("giving, taking and giving up need the right password and a real target, and take no other field", async () => {
  const { as, ids, lines, tries, everything } = await withOwners();
  const [cora, olivia] = [await as("cora"), await as("olivia")];
  const before = everything();
  tries.length = 0;
  for (const [what, id, password, status, answer] of [
    ["", ids.second, "wrong", 200, null],
    ["/take", ids.cora, "", 200, null],
    ["", ids.mira, PASSWORD, 403, { error: "forbidden" }],
    ["", ids.olivia, PASSWORD, 403, { error: "forbidden" }],
    ["/take", ids.olivia, PASSWORD, 403, { error: "forbidden" }],
    ["", "__proto__", PASSWORD, 404, { error: "unknown" }],
    ["/take", "nobody", PASSWORD, 404, { error: "unknown" }],
  ] as const) expect([what, id, ...(await ownersCall(olivia, what, id, password))]).toEqual([what, id, status, answer]);
  expect(await giveUp(cora, "wrong")).toEqual([200, null]);
  expect(await giveUp(olivia)).toEqual([403, { error: "forbidden" }]);
  for (const url of ["/api/owners", "/api/owners/take"]) for (const body of [{ id: ids.second }, { password: PASSWORD }, { id: [ids.second], password: PASSWORD }, { id: ids.second, password: PASSWORD, owner: true }]) expect([body, ...(await olivia.call("POST", url, body))]).toEqual([body, 400, { error: "invalid" }]);
  const account = ids.cora;
  for (const body of [{}, { account, password: null }, { account, password: PASSWORD, id: ids.second }]) expect([body, ...(await cora.call("POST", "/api/owners/giveUp", body))]).toEqual([body, 400, { error: "invalid" }]);
  expect([everything(), lines, tries.map(({ outcome }) => outcome)]).toEqual([before, Array(3).fill([expect.anything(), { kind: "passwordWrong" }]), ["wrong", "wrong", "wrong"]]);
});

test("with two-factor on a code is needed too", async () => {
  const { as, ids, parts, others } = await withOwners();
  const [cora, olivia] = [await as("cora"), await as("olivia")];
  const codes = [withTwoFactor(parts, ids.cora), withTwoFactor(parts, ids.olivia)];
  expect([await giveUp(cora), await ownersCall(olivia, "", ids.second), others()]).toEqual([[200, null], [200, null], ["cora"]]);
  expect(await olivia.call("POST", "/api/owners", { id: ids.second, password: PASSWORD, code: codes[1].code() })).toEqual([200, 10 * MINUTE]);
  expect(await cora.call("POST", "/api/owners/giveUp", { account: cora.me(), password: PASSWORD, code: codes[0].code() })).toEqual([200, 10 * MINUTE]);
  expect(others()).toEqual(["second"]);
});

test("another owner gives it up, stays an admin and signed in here, and is out everywhere else", async () => {
  const { as, ids, lines, others } = await withOwners();
  const [phone, page] = [await as("cora"), await as("cora")];
  const stream = await page.listen();
  expect(await giveUp(page)).toEqual([200, 10 * MINUTE]);
  expect([others(), await status(phone), await status(page), stream.over()]).toEqual([[], "signedOut", "signedIn", false]);
  expect((await page.send("GET", "/api/session")).json().account).toEqual({ id: ids.cora, name: "cora", admin: true, ownPassword: true, servers: {} });
  expect(lines).toEqual([[expect.objectContaining({ id: ids.cora }), { kind: "ownerGivenUp", account: "cora" }]]);
  // Only once, and an admin can change them again.
  expect(await giveUp(page)).toEqual([403, { error: "forbidden" }]);
  expect(await patch(await as("adam"), ids.cora, { admin: false })).toEqual([204, ""]);
});

test("handing over to another owner leaves one main owner, who is no other one beside that", async () => {
  const { as, ids, owners, others, lines } = await withOwners();
  const [olivia, cora] = [await as("olivia"), await as("cora")];
  expect(await handOver(olivia, ids.cora)).toEqual([200, 10 * MINUTE]);
  expect([owners(), others(), await status(olivia), await status(cora)]).toEqual([[ids.cora], ["olivia"], "signedIn", "signedIn"]);
  expect(await one(cora, "cora")).toEqual({ id: ids.cora, name: "cora", admin: true, owner: true, ownPassword: true, servers: {} });
  expect(lines.map(([, deed]) => deed)).toEqual([{ kind: "handedOver", account: "cora" }]);
  // And back.
  expect([await handOver(cora, ids.olivia), owners(), others()]).toEqual([[200, 10 * MINUTE], [ids.olivia], ["cora"]]);
});

test("a main owner who changes the roles of another owner is told so in the log, and their admin stays", async () => {
  const { as, ids, lines, others } = await withOwners();
  const olivia = await as("olivia");
  expect(await patch(olivia, ids.cora, { servers: { survival: "helper" } })).toEqual([204, ""]);
  expect(lines.map(([, deed]) => deed)).toEqual([{ kind: "accountChanged", account: "cora", parts: ["servers"], role: "coOwner" }]);
  expect(await patch(olivia, ids.cora, { admin: false, password: "short" })).toEqual([403, { error: "forbidden" }]);
  expect(others()).toEqual(["cora"]);
});

test("what happens while scrypt runs counts for giving, taking, giving up and for what an owner does", async () => {
  const all = await withOwners();
  const { as, ids, sql, late, lines, parts, everything } = all;
  const no = [403, { error: "forbidden" }];
  const moved = () => (sql("UPDATE accounts SET coOwner = 0 WHERE id = ?", ids.cora), sql("UPDATE owner SET account = ?", ids.cora));
  const during: [string, "check" | "hash", () => unknown, (page: Page) => Promise<[number, never]>, unknown[]][] = [
    ["olivia", "check", moved, (page) => ownersCall(page, "", ids.second), no],
    ["olivia", "check", moved, (page) => ownersCall(page, "/take", ids.cora), no],
    ["olivia", "check", () => sql("DELETE FROM accounts WHERE id = ?", ids.cora), (page) => ownersCall(page, "/take", ids.cora), [404, { error: "unknown" }]],
    ["olivia", "check", () => sql("UPDATE accounts SET admin = 0 WHERE id = ?", ids.second), (page) => ownersCall(page, "", ids.second), no],
    ["olivia", "check", () => sql("UPDATE accounts SET ownPassword = 0 WHERE id = ?", ids.second), (page) => ownersCall(page, "", ids.second), [409, { error: "notOwnPassword" }]],
    ["olivia", "check", () => sql("DELETE FROM accounts WHERE id = ?", ids.second), (page) => ownersCall(page, "", ids.second), [404, { error: "unknown" }]],
    ["olivia", "check", () => parts.sessions.change(({ end }) => end({ account: ids.olivia })), (page) => ownersCall(page, "", ids.second), [401, { error: "signedOut" }]],
    ["cora", "check", () => sql("UPDATE accounts SET coOwner = 0 WHERE id = ?", ids.cora), giveUp, no],
    ["cora", "check", moved, giveUp, no],
    // They set a password, and it is not their right any more, or the other one became an owner.
    ["cora", "hash", () => sql("UPDATE accounts SET coOwner = 0, admin = 0 WHERE id = ?", ids.cora), (page) => patch(page, ids.second, { password: NEXT }), no],
    ["cora", "hash", () => sql("UPDATE accounts SET coOwner = 1 WHERE id = ?", ids.second), (page) => patch(page, ids.second, { password: NEXT }), no],
    ["adam", "hash", () => sql("UPDATE accounts SET coOwner = 1 WHERE id = ?", ids.second), (page) => patch(page, ids.second, { password: NEXT }), no],
    ["olivia", "hash", moved, (page) => patch(page, ids.cora, { password: NEXT }), no],
  ];
  for (const [who, when, happens, call, answer] of during) {
    await back(all, ids, who);
    const page = await as(who);
    let after: unknown;
    late[when] = () => {
      happens();
      after = everything();
    };
    const got = await call(page);
    late[when] = () => {};
    expect([who, String(happens), String(call), got, everything(), lines]).toEqual([who, String(happens), String(call), answer, after, []]);
  }
});

test("a hand over, giving, taking and giving up at the same moment leave one main owner, whichever is first", async () => {
  const all = await withOwners();
  const { as, ids, parts, owners, others } = all;
  const pairs: ((main: Page, cora: Page) => Promise<[number, never]>)[][] = [
    [(main) => handOver(main, ids.cora), (main) => ownersCall(main, "/take", ids.cora)],
    [(main) => handOver(main, ids.cora), (_, cora) => giveUp(cora)],
    [(main) => handOver(main, ids.second), (main) => ownersCall(main, "", ids.second)],
    [(main) => handOver(main, ids.cora), (main) => handOver(main, ids.second)],
    [(main) => ownersCall(main, "", ids.second), (main) => ownersCall(main, "/take", ids.second)],
    [(main) => ownersCall(main, "/take", ids.cora), (_, cora) => giveUp(cora)],
    [(main) => ownersCall(main, "/take", ids.cora), (_, cora) => patch(cora, ids.second, { password: NEXT })],
  ];
  const ends = new Set<string>();
  for (const pair of pairs) for (const order of [pair, pair.toReversed()]) {
    await back(all, ids, "olivia");
    const [main, cora] = [await as("olivia"), await as("cora")];
    const answers = await Promise.all(order.map((call) => call(main, cora)));
    for (const [status] of answers) expect([200, 204, 401, 403]).toContain(status);
    expect(answers.some(([status]) => status < 300)).toBe(true);
    const [owner] = owners();
    expect([owners().length, parts.db.prepare("SELECT count(*) FROM accounts JOIN owner ON account = accounts.id WHERE coOwner = 1").pluck().get()]).toEqual([1, 0]);
    // The last main owner is another one now, and nobody lost that without a call for it.
    if (owner !== ids.olivia) expect(others()).toContain("olivia");
    ends.add(JSON.stringify([owner === ids.olivia, others()]));
  }
  expect(ends.size).toBeGreaterThan(3);
});
