import { expect, test } from "vitest";
import type { ActivityPage } from "../../../shared/activity.ts";
import type { ActivityLog } from "../activity.ts";
import { buildApp } from "../app.ts";
import { newToken } from "../http/cookies.ts";
import { browser, filledApp, openLimits, PASSWORD } from "../testAccounts.ts";
import { testParts } from "../testParts.ts";
import { createLimits } from "./limits.ts";
import { createPasswords, type Passwords } from "./passwords.ts";

const NEXT = "another-fine-horse";
const MINUTE = 60_000;

/** The filled app, a clock to move, what the log got, and what happens while scrypt runs. limited: with the real limits. */
async function filled({ settings = { N: 16, r: 1, p: 1 }, fails = false, limited = false } = {}) {
  const real = createPasswords(settings);
  const slow: { during: (work: "check" | "hash") => void | Promise<void>; ran: string[] } = { during: () => {}, ran: [] };
  const after = async <T>(work: "check" | "hash", result: Promise<T>) => {
    slow.ran.push(work);
    const value = await result;
    await slow.during(work);
    return value;
  };
  const passwords: Passwords = {
    ...real,
    hash: (...given) => after("hash", real.hash(...given)),
    check: (...given) => after("check", real.check(...given)),
    checkNothing: (...given) => after("check", real.checkNothing(...given)),
  };
  const lines: Parameters<ActivityLog["add"]>[] = [];
  const log: ActivityLog = {
    add(...line) {
      if (fails) throw new Error("the disk is full");
      return lines.push(line);
    },
    kicked() {},
  };
  const time = { now: Date.UTC(2026, 11, 27) };
  const all = await filledApp({ passwords, log, clock: () => time.now, ...(limited && { limits: createLimits(() => performance.now()) }) });
  slow.ran.length = 0;
  const one = (sql: string, ...values: unknown[]) => all.parts.db.prepare(sql).pluck().get(...values);
  return { ...all, slow, lines, time, one, hashOf: (name: string) => one("SELECT hash FROM accounts WHERE name = ?", name) as string };
}
const confirm = (page: ReturnType<typeof browser>, password = PASSWORD) => page.call("POST", "/api/session/confirm", { account: page.me(), password });
const change = (page: ReturnType<typeof browser>, next = NEXT, current = PASSWORD) => page.call("POST", "/api/session/password", { account: page.me(), current, next });
const status = async (page: ReturnType<typeof browser>) => (await page.send("GET", "/api/session")).json().status;

test("a sign in opens a session, says who it is and sets both cookies", async () => {
  const { open, ids, lines, tries } = await filled();
  const page = open();
  expect(await page.call("GET", "/api/session")).toEqual([200, { status: "signedOut" }]);
  const answer = await page.signIn("OLIVIA");
  const expected = { status: "signedIn", account: { id: ids.olivia, name: "olivia", admin: true, owner: true, ownPassword: true, servers: {} }, confirmedFor: 10 * MINUTE };
  expect([answer.statusCode, answer.json()]).toEqual([200, expected]);
  expect([answer.headers["set-cookie"]].flat().map((line) => line?.replace(/=[\w-]{43};/, "=token;"))).toEqual(["specula=token; Max-Age=2592000; Path=/; HttpOnly; SameSite=Strict", "specula-known=token; Max-Age=7776000; Path=/; HttpOnly; SameSite=Strict"]);
  expect(await page.call("GET", "/api/session")).toEqual([200, expected]);
  expect(lines).toEqual([[{ id: ids.olivia, name: "olivia" }, { kind: "signIn" }]]);
  expect(tries).toEqual([{ who: { address: "127.0.0.1", name: "OLIVIA" }, outcome: "finished" }]);
});

test("a wrong password and an unknown name look the same, and the typed name is not in the log", async () => {
  const { open, ids, lines, slow, tries } = await filled();
  const tell = async (name: string) => {
    const { statusCode, body, headers } = await open().send("POST", "/api/session", { name, password: "wrong" });
    return [statusCode, body, { ...headers, date: "" }];
  };
  const wrong = await tell("mira");
  expect(wrong.slice(0, 2)).toEqual([200, "null"]);
  for (const name of ["nobody", "", "__proto__", "mira\0", "' OR 1=1 --", PASSWORD]) expect(await tell(name)).toEqual(wrong);
  expect(slow.ran).toEqual(Array(7).fill("check"));
  expect(tries.map(({ outcome }) => outcome)).toEqual(Array(7).fill("wrong"));
  expect(lines).toEqual([[{ id: ids.mira, name: "mira" }, { kind: "signInFailed" }], ...Array(6).fill(["unknown", { kind: "signInFailed" }])]);
});

test("before the setup nobody signs in, and no scrypt runs", async () => {
  const passwords = createPasswords({ N: 3, r: 1, p: 1 });
  const page = browser(buildApp(testParts({ passwords })));
  expect(await page.call("GET", "/api/session")).toEqual([200, { status: "setup" }]);
  expect(await page.call("POST", "/api/session", { name: "olivia", password: PASSWORD })).toEqual([200, null]);
});

test("a body of a wrong form is refused before any work", async () => {
  const { open, slow, tries } = await filled();
  const page = open();
  await page.signIn("mira");
  slow.ran.length = tries.length = 0;
  const all = { name: "mira", password: PASSWORD };
  for (const body of [{}, [], { name: "mira" }, { ...all, name: ["mira"] }, { ...all, password: 1 }, { ...all, password: null }, { ...all, owner: true }, { ...all, password: "x".repeat(1001) }, "{", '{"name":"mira","password":"x","__proto__":{}}']) {
    expect([body, ...(await page.call("POST", "/api/session", body))]).toEqual([body, 400, { error: "invalid" }]);
  }
  expect(await page.call("POST", "/api/session/confirm", { account: page.me(), password: PASSWORD, id: "x" })).toEqual([400, { error: "invalid" }]);
  expect(await page.call("POST", "/api/session/password", { account: page.me(), current: PASSWORD, next: 1234567890 })).toEqual([400, { error: "invalid" }]);
  expect([slow.ran, tries]).toEqual([[], []]);
});

test("a cookie from before the sign in is worth nothing after it", async () => {
  const { open, app, parts, ids } = await filled();
  const planted = newToken();
  const victim = open();
  victim.cookies.set("specula", planted).set("specula-known", planted);
  await victim.signIn("mira");
  expect([victim.cookies.get("specula"), victim.cookies.get("specula-known")]).not.toContain(planted);
  expect(await status(browser(app, new Map([["specula", planted]])))).toBe("signedOut");
  expect(parts.sessions.knownBrowser(planted, ids.mira)).toBeNull();
  // The next one here ends the last, also of another account.
  const last = new Map(victim.cookies);
  await victim.signIn("jonas");
  expect([await status(victim), await status(browser(app, last))]).toEqual(["signedIn", "signedOut"]);
});

test("a known browser counts for itself, only for its own accounts", async () => {
  const { open, tries, ids } = await filled();
  const page = open();
  await page.signIn("mira");
  await page.signIn("mira");
  await page.signIn("olivia");
  await page.signIn("nobody");
  expect(tries.map(({ who }) => ("knownBrowser" in who ? who.account : "address" in who && who.name))).toEqual(["mira", ids.mira, "olivia", "nobody"]);
});

test("a limit that waits answers how long, without any work", async () => {
  const { limits } = openLimits();
  let waitFor = 0;
  const { open } = await filledApp({ limits: { begin: (who) => (waitFor ? { waitFor } : limits.begin(who)) }, passwords: { ...createPasswords({ N: 16, r: 1, p: 1 }) } });
  const page = open();
  await page.signIn("mira");
  waitFor = 5000;
  for (const answer of [await page.call("POST", "/api/session", { name: "mira", password: PASSWORD }), await confirm(page), await change(page)]) expect(answer).toEqual([429, { error: "wait", waitFor: 5000 }]);
});

test("a full queue is busy and no wrong try", async () => {
  const { open, tries, lines } = await filled({ settings: { N: 2 ** 12, r: 8, p: 1 } });
  const [inside, familiar] = [open(), open()];
  await inside.signIn("mira");
  await familiar.signIn("mira");
  tries.length = lines.length = 0;
  const many = Promise.all(Array.from({ length: 30 }, () => open().call("POST", "/api/session", { name: "nobody", password: "wrong" })));
  // An open session and a browser that signed in before have a place of their own.
  const [confirmed, again] = await Promise.all([confirm(inside), familiar.signIn("mira")]);
  expect([confirmed, again.json().status]).toEqual([[200, 10 * MINUTE], "signedIn"]);
  const answers = (await many).map(([code, body]) => JSON.stringify([code, body])).sort();
  expect(answers).toEqual([...Array(11).fill("[200,null]"), ...Array(19).fill('[503,{"error":"busy"}]')]);
  expect(["wrong", "none", "finished"].map((how) => tries.filter(({ outcome }) => outcome === how).length)).toEqual([11, 19, 2]);
  expect(lines).toHaveLength(12);
});

test("one account with many sessions checks one password at a time, so nobody else has to wait for it", async () => {
  const { open, slow } = await filled({ settings: { N: 2 ** 12, r: 8, p: 1 }, limited: true });
  const helper = Array.from({ length: 14 }, open);
  const [owner, moderator] = [open(), open()];
  for (const page of helper) await page.signIn("jonas");
  await owner.signIn("olivia");
  await moderator.signIn("mira");
  slow.ran.length = 0;
  // From open sessions, from a known browser and with a new password.
  const [device, other] = helper.splice(0, 2);
  const many = Promise.all([...helper.map((page) => confirm(page)), device.call("POST", "/api/session", { name: "jonas", password: PASSWORD }), change(other)]);
  const [confirmed, again] = await Promise.all([confirm(owner), moderator.signIn("mira")]);
  expect([confirmed, again.statusCode]).toEqual([[200, 10 * MINUTE], 200]);
  expect(await many).toEqual([[200, 10 * MINUTE], ...Array(13).fill([429, { error: "wait", waitFor: 1000 }])]);
  expect(slow.ran).toHaveLength(3);
  // It is over with the answer, and waiting was no wrong try.
  for (const page of helper) expect(await confirm(page)).toEqual([200, 10 * MINUTE]);
});

test("an error on the way opens nothing and is no wrong try", async () => {
  const { open, tries, parts } = await filled({ fails: true });
  const page = open();
  expect((await page.signIn("mira")).statusCode).toBe(500);
  expect([page.cookies.size, parts.db.prepare("SELECT count(*) FROM sessions").pluck().get(), tries.map(({ outcome }) => outcome)]).toEqual([0, 0, ["right"]]);
});

test("a hash with old settings becomes a new one with the sign in, but never over a newer password", async () => {
  const { open, parts, slow, hashOf } = await filled();
  const old = await createPasswords({ N: 8, r: 1, p: 1 }).hash(PASSWORD, "known");
  const set = (hash: string) => parts.db.prepare("UPDATE accounts SET hash = ? WHERE name = 'mira'").run(hash);
  set(old);
  await open().signIn("mira", "wrong");
  expect(hashOf("mira")).toBe(old);
  expect((await open().signIn("mira")).json().status).toBe("signedIn");
  expect(hashOf("mira")).toMatch(/^scrypt\$16\$/);
  expect((await open().signIn("mira")).json().status).toBe("signedIn");
  set(old);
  slow.during = (work) => {
    if (work === "hash") set("newer");
  };
  expect((await open().signIn("mira")).json()).toBeNull();
  expect(hashOf("mira")).toBe("newer");
});

test("any call keeps a session open, one without use ends", async () => {
  const { open, time } = await filled();
  const [page, other] = [open(), open()];
  await page.signIn("mira");
  await other.signIn("mira");
  const tenDays = 10 * 24 * 60 * MINUTE;
  time.now += tenDays;
  await page.send("GET", "/api/session");
  time.now += tenDays;
  expect([await status(page), await status(other)]).toEqual(["signedIn", "signedOut"]);
});

test("signing out ends the session at once, and twice is fine", async () => {
  const { open, app, ids, parts, lines } = await filled();
  const page = open();
  await page.signIn("mira");
  const copy = browser(app, new Map(page.cookies), page.me());
  const ended: string[][] = [];
  parts.sessions.onEnd((gone) => ended.push(gone));
  const answer = await page.send("DELETE", "/api/session");
  expect([answer.statusCode, answer.body, answer.headers["set-cookie"]]).toEqual([204, "", "specula=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict"]);
  expect([await status(copy), ended.length, page.cookies.has("specula-known")]).toEqual(["signedOut", 1, true]);
  expect((await copy.send("DELETE", "/api/session")).statusCode).toBe(204);
  expect(lines.slice(1)).toEqual([[{ id: ids.mira, name: "mira" }, { kind: "signOut" }]]);
});

test("the password confirms for ten minutes, a wrong one is null and changes nothing", async () => {
  const { open, time, tries, parts, ids } = await filled();
  const page = open();
  await page.signIn("adam");
  const who = { session: parts.db.prepare("SELECT id FROM sessions").pluck().get(), account: ids.adam };
  time.now += 11 * MINUTE;
  const confirmedFor = async () => (await page.send("GET", "/api/session")).json().confirmedFor;
  expect(await confirmedFor()).toBe(0);
  expect([await confirm(page, "wrong"), await confirmedFor()]).toEqual([[200, null], 0]);
  expect([await confirm(page), await confirmedFor()]).toEqual([[200, 10 * MINUTE], 10 * MINUTE]);
  expect(tries.slice(1)).toEqual([{ who, outcome: "wrong" }, { who, outcome: "finished" }]);
});

test("the last wrong try ends the session, and the log says both", async () => {
  const { open, endNext, ids, lines } = await filled();
  const [page, other] = [open(), open()];
  await page.signIn("mira");
  await other.signIn("mira");
  lines.length = 0;
  endNext();
  expect(await confirm(page, "wrong")).toEqual([401, { error: "signedOut" }]);
  expect([await status(page), await status(other)]).toEqual(["signedOut", "signedIn"]);
  const by = expect.objectContaining({ id: ids.mira, name: "mira" });
  expect(lines).toEqual([[by, { kind: "passwordWrong" }], [by, { kind: "triedTooOften" }]]);
});

test("a wrong password in a session is in the log for each question, a right one or a refused call is not", async () => {
  const { open, app, ids, lines, slow, parts } = await filled();
  const page = open();
  await page.signIn("olivia");
  parts.db.prepare("UPDATE accounts SET ownPassword = 1").run();
  lines.length = 0;
  const handOver = (password: string) => page.call("POST", "/api/owner", { id: ids.adam, password });
  for (const answer of [await confirm(page, "S3CRET one"), await change(page, NEXT, "S3CRET two"), await handOver("S3CRET three")]) expect(answer).toEqual([200, null]);
  const wrong = [expect.objectContaining({ id: ids.olivia, name: "olivia" }), { kind: "passwordWrong" }];
  expect(lines).toEqual([wrong, wrong, wrong]);
  await confirm(page);
  await change(page, "short", "wrong");
  await browser(app).call("POST", "/api/session/confirm", { account: page.me(), password: "wrong" });
  expect(lines).toHaveLength(3);
  // The session is over once scrypt is through: it still was a wrong try.
  slow.during = () => parts.sessions.change(({ end }) => end({ account: ids.olivia }));
  expect(await confirm(page, "wrong")).toEqual([200, null]);
  expect(lines).toEqual([wrong, wrong, wrong, wrong]);
});

test("the real log counts five wrong ones in a session as one entry, and the twentieth ends it with an entry of its own", async () => {
  const steady = { now: 0 };
  const { open } = await filledApp({ limits: createLimits(() => steady.now) });
  const [admin, page] = [open(), open()];
  await admin.signIn("adam");
  await page.signIn("mira");
  const log = async () => ((await admin.send("GET", "/api/activity?groups=accounts")).json() as ActivityPage).entries.filter(({ by }) => typeof by === "object" && by.name === "mira").map((entry) => [entry.kind, "count" in entry && entry.count]);
  const wrong = async (times: number) => {
    for (let i = 0; i < times; i++) {
      steady.now += 5 * MINUTE;
      await confirm(page, "wrong");
    }
  };
  await wrong(5);
  expect(await log()).toEqual([["passwordWrong", 5], ["signIn", false]]);
  await wrong(14);
  expect([await status(page), await log()]).toEqual(["signedIn", [["passwordWrong", 19], ["signIn", false]]]);
  await wrong(1);
  expect([await status(page), await log()]).toEqual(["signedOut", [["triedTooOften", false], ["passwordWrong", 20], ["signIn", false]]]);
});

test("when the entry of the end cannot be written, the last try leaves nothing behind, and the next wrong one ends the session", async () => {
  const steady = { now: 0 };
  const { open, parts } = await filledApp({ limits: createLimits(() => steady.now) });
  const page = open();
  await page.signIn("mira");
  const wrong = async () => {
    steady.now += 5 * MINUTE;
    return (await confirm(page, "wrong"))[0];
  };
  const log = () => parts.db.prepare("SELECT kind, count FROM activity WHERE kind <> 'signIn' ORDER BY id").raw().all();
  for (let i = 0; i < 19; i++) await wrong();
  parts.db.exec("CREATE TRIGGER full BEFORE INSERT ON activity WHEN new.kind = 'triedTooOften' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  expect([await wrong(), await status(page), log()]).toEqual([500, "signedIn", [["passwordWrong", 19]]]);
  parts.db.exec("DROP TRIGGER full");
  expect([await wrong(), await status(page), log()]).toEqual([401, "signedOut", [["passwordWrong", 20], ["triedTooOften", null]]]);
});

test("a new password ends the other sessions, forgets the other browsers and is the own one", async () => {
  const { open, app, parts, ids, lines, one, time, hashOf } = await filled();
  const [page, other, stranger] = [open(), open(), open()];
  await other.signIn("mira");
  await stranger.signIn("jonas");
  await page.signIn("mira");
  parts.db.exec("UPDATE accounts SET ownPassword = 0");
  const heard: string[][] = [];
  parts.sessions.onEnd((gone) => heard.push(gone));
  time.now += 11 * MINUTE;
  expect(await change(page)).toEqual([200, 10 * MINUTE]);
  expect(await Promise.all([page, other, stranger].map(status))).toEqual(["signedIn", "signedOut", "signedIn"]);
  expect(heard.flat()).toHaveLength(1);
  const known = (each: typeof page, id: string) => parts.sessions.knownBrowser(each.cookies.get("specula-known")!, id) !== null;
  expect([known(page, ids.mira), known(other, ids.mira), known(stranger, ids.jonas)]).toEqual([true, false, true]);
  expect(["mira", "jonas"].map((name) => one("SELECT ownPassword FROM accounts WHERE name = ?", name))).toEqual([1, 0]);
  expect((await page.send("GET", "/api/session")).json().account.ownPassword).toBe(true);
  expect(lines.at(-1)).toEqual([{ id: ids.mira, name: "mira" }, { kind: "passwordChanged" }]);
  expect(hashOf("mira")).not.toContain(NEXT);
  expect((await browser(app).signIn("mira")).json()).toBeNull();
  expect((await browser(app).signIn("mira", NEXT)).json().status).toBe("signedIn");
});

test("a copy of the cookies is worth nothing after a new password", async () => {
  const { open, app, parts, ids, time } = await filled();
  const page = open();
  const signedIn = (await page.signIn("mira")).json();
  const copy = browser(app, new Map(page.cookies), page.me());
  expect(await status(copy)).toBe(signedIn.status);
  time.now += 10 * 86_400_000;
  const answer = await page.send("POST", "/api/session/password", { account: page.me(), current: PASSWORD, next: NEXT });
  // The session goes on, but not for longer.
  expect(answer.cookies.find(({ name }) => name === "specula")?.maxAge).toBe(20 * 86_400);
  expect([await status(page), await status(copy)]).toEqual(["signedIn", "signedOut"]);
  expect(parts.sessions.list(ids.mira)).toHaveLength(1);
  expect(parts.sessions.knownBrowser(copy.cookies.get("specula-known")!, ids.mira)).toBeNull();
  expect(parts.sessions.knownBrowser(page.cookies.get("specula-known")!, ids.mira)).not.toBeNull();
});

test("a password that may not be the new one changes nothing", async () => {
  const { open, parts, hashOf, one, tries } = await filled();
  const page = open();
  await page.signIn("mira");
  parts.db.exec("UPDATE accounts SET ownPassword = 0");
  const before = hashOf("mira");
  for (const [next, code] of [["Minecraft123", "tooCommon"], ["Password123!", "tooCommon"], ["1234567890", "tooCommon"], ["mira1234", "invalid"], ["mira123456789", "tooCommon"], ["123456789", "invalid"], ["x".repeat(201), "invalid"], [PASSWORD, "same"]]) {
    expect([next, ...(await change(page, next))]).toEqual([next, 400, { error: code }]);
  }
  // Without the right one nobody learns whether it is the same.
  expect([await change(page, PASSWORD, "wrong"), await change(page, NEXT, "wrong")]).toEqual([[200, null], [200, null]]);
  expect([hashOf("mira"), one("SELECT ownPassword FROM accounts WHERE name = 'mira'")]).toEqual([before, 0]);
  expect(tries.slice(1).map(({ outcome }) => outcome)).toEqual(["right", "wrong", "wrong"]);
});

test("what happens while scrypt runs counts: a new password, a session that ended, an account that is gone", async () => {
  const { open, parts, slow, ids, one, hashOf, lines } = await filled();
  const first = hashOf("mira");
  const other = await parts.passwords.hash(NEXT, "known");
  const db = parts.db;
  const reset = () => db.prepare("UPDATE accounts SET hash = ? WHERE id = ?").run(first, ids.mira);
  const newPassword = () => void db.prepare("UPDATE accounts SET hash = ? WHERE id = ?").run(other, ids.mira);
  const ended = () => parts.sessions.change((c) => c.end({ account: ids.mira }));
  const during = async (happens: () => void, call: (page: ReturnType<typeof browser>) => Promise<unknown>) => {
    slow.during = () => {};
    reset();
    const page = open();
    await page.signIn("mira");
    db.prepare("UPDATE sessions SET confirmedAt = 0").run();
    slow.during = happens;
    const answer = await call(page);
    slow.during = () => {};
    return [answer, one("SELECT max(confirmedAt) FROM sessions") ?? 0, hashOf("mira") === first || hashOf("mira") === other];
  };
  expect(await during(newPassword, async () => (await open().signIn("mira")).json())).toEqual([null, 0, true]);
  // Answered as wrong, so the log has it too.
  const failed = [{ id: ids.mira, name: "mira" }, { kind: "signInFailed" }];
  expect(lines.at(-1)).toEqual(failed);
  expect(await during(newPassword, (page) => confirm(page))).toEqual([[200, null], 0, true]);
  expect(await during(newPassword, (page) => change(page, "a-third-fine-horse"))).toEqual([[200, null], 0, true]);
  expect(await during(ended, (page) => confirm(page))).toEqual([[401, { error: "signedOut" }], 0, true]);
  expect(await during(ended, (page) => change(page))).toEqual([[401, { error: "signedOut" }], 0, true]);
  expect(hashOf("mira")).toBe(first);
  const page = open();
  await page.signIn("mira");
  slow.during = () => void db.prepare("DELETE FROM accounts WHERE id = ?").run(ids.mira);
  expect((await open().signIn("mira")).json()).toBeNull();
  expect(lines.at(-1)).toEqual(failed);
  expect(one("SELECT count(*) FROM sessions WHERE account = ?", ids.mira)).toBe(0);
});

test("two new passwords at once from one account: one counts", async () => {
  const { open, hashOf } = await filled();
  const [one, two] = [open(), open()];
  await one.signIn("mira");
  await two.signIn("mira");
  const answers = await Promise.all([change(one), change(two, "a-third-fine-horse")]);
  expect(answers.map(([code]) => code).sort()).toEqual([200, 401]);
  expect((await Promise.all([one, two].map(status))).sort()).toEqual(["signedIn", "signedOut"]);
  expect(hashOf("mira")).toMatch(/^scrypt/);
});
