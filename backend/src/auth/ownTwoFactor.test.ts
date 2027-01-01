import { expect, test } from "vitest";
import { browser, filledApp, PASSWORD } from "../testAccounts.ts";
import { createLimits } from "./limits.ts";
import { codeAt, stepAt } from "./totp.ts";

const MINUTE = 60_000;
type Page = ReturnType<typeof browser>;
const URL_ = "/api/session/two-factor";
const start = (page: Page, password = PASSWORD, code?: string) => page.call("POST", URL_, { account: page.me(), password, code });
const finish = (page: Page, code: string) => page.call("POST", `${URL_}/finish`, { account: page.me(), code });
const own = async (page: Page) => (await page.call("GET", URL_))[1];
const status = async (page: Page) => (await page.send("GET", "/api/session")).json().status;
const EXPIRED = [409, { error: "expired" }];
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** Reads the secret back as an app does. */
const bytesOf = (secret: string) => Buffer.from([...secret].map((letter) => LETTERS.indexOf(letter).toString(2).padStart(5, "0")).join("").match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));

/** limited: with the real limits, on the same clock. */
async function filled(limited = false) {
  const time = { now: Date.UTC(2026, 11, 27) };
  const all = await filledApp({ clock: () => time.now, ...(limited && { limits: createLimits(() => time.now) }) });
  const { db } = all.parts;
  const kinds = () => db.prepare("SELECT kind FROM activity WHERE kind <> 'signIn' ORDER BY id").pluck().all();
  const as = async (name: string) => {
    const page = all.open();
    await page.signIn(name);
    return page;
  };
  /** Starts it and returns the app that read the QR code. */
  const scan = async (page: Page, code?: string) => {
    const [answer, body] = await start(page, PASSWORD, code) as unknown as [number, { secret: string; address: string; expiresIn: number }];
    expect([answer, body]).toEqual([200, { secret: expect.stringMatching(/^[A-Z2-7]{32}$/), address: expect.any(String), expiresIn: 10 * MINUTE }]);
    expect(new URL(body.address).searchParams.get("secret")).toBe(body.secret);
    return (off = 0) => codeAt(bytesOf(body.secret), stepAt(time.now) + off);
  };
  /** Turns it on. */
  const turnOn = async (page: Page) => {
    const code = await scan(page);
    const [, codes] = await finish(page, code());
    return { code, codes: codes as unknown as string[] };
  };
  return { ...all, db, time, kinds, as, scan, turnOn };
}

test("turning it on asks for the password in the same call, also right after the sign in", async () => {
  const { as, db, time, kinds } = await filled();
  const page = await as("mira");
  expect(await own(page)).toEqual({ on: false, codesLeft: 0 });
  time.now += MINUTE;
  expect(await page.call("POST", URL_, {})).toEqual([400, { error: "invalid" }]);
  expect([await start(page, "wrong"), await finish(page, "000000")]).toEqual([[200, null], EXPIRED]);
  expect([db.prepare("SELECT count(*) FROM twoFactorSetups").pluck().get(), kinds()]).toEqual([0, ["passwordWrong"]]);
});

test("the first code turns it on, shows ten recovery codes once and ends every other session and known browser", async () => {
  const { app, as, scan, kinds, parts, ids, db, time } = await filled();
  const [page, other, stranger] = [await as("mira"), await as("mira"), await as("jonas")];
  const copy = browser(app, new Map(page.cookies), page.me());
  const code = await scan(page);
  time.now += 9 * MINUTE;
  expect([await finish(page, "000000"), await own(page), await status(other)]).toEqual([[200, null], { on: false, codesLeft: 0 }, "signedIn"]);
  const answer = await page.send("POST", `${URL_}/finish`, { account: page.me(), code: code() });
  expect(answer.json()).toHaveLength(10);
  expect(answer.cookies.map(({ name, maxAge }) => [name, maxAge])).toEqual([["specula", 30 * 86_400 - 9 * 60]]);
  expect([await own(page), await Promise.all([page, other, copy, stranger].map(status))]).toEqual([{ on: true, codesLeft: 10 }, ["signedIn", "signedOut", "signedOut", "signedIn"]]);
  expect(db.prepare("SELECT DISTINCT account FROM knownBrowsers").pluck().all()).toEqual([ids.jonas]);
  expect(parts.sessions.list(ids.mira)).toHaveLength(1);
  expect(kinds()).toEqual(["twoFactorOn"]);
  // It counts as used.
  expect(await page.call("POST", "/api/session/confirm", { account: page.me(), password: PASSWORD, code: code() })).toEqual([200, null]);
  expect(await finish(page, code(1))).toEqual(EXPIRED);
});

/** Whatever is under way arrives. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("what this browser has open with its old token ends once it can have the new one, and connects again", async () => {
  const { app, as, scan } = await filled();
  let beforeAnswer = async () => {};
  app.addHook("onSend", async ({ routeOptions }) => {
    if (routeOptions.url === `${URL_}/finish`) await beforeAnswer();
  });
  const [page, other] = [await as("mira"), await as("mira")];
  const [mine, elsewhere] = [await page.listen(), await other.listen()];
  let early: boolean | undefined;
  beforeAnswer = async () => {
    await settle();
    early = mine.over();
  };
  const code = await scan(page);
  expect((await finish(page, code()))[1]).toHaveLength(10);
  await settle();
  expect([early, mine.over(), elsewhere.over(), elsewhere.heard().at(-1)]).toEqual([false, true, true, { type: "ended" }]);
  // It is no end for the page here.
  expect(mine.heard()).not.toContainEqual({ type: "ended" });
  expect((await page.listen()).heard().at(-1)).toEqual({ type: "ready" });
});

test("the open pages of admins hear when it is turned on or off, and nothing changes for them when it is set up again", async () => {
  const { as, scan, turnOn, time } = await filled();
  const [page, admin] = [await as("mira"), await (await as("adam")).listen()];
  const hears = async (act: () => Promise<unknown>) => {
    const before = admin.heard().length;
    await act();
    await settle();
    return admin.heard().slice(before).map(({ type }) => type);
  };
  let code = (_?: number) => "";
  expect(await hears(() => scan(page))).toEqual([]);
  expect(await hears(async () => ({ code } = await turnOn(page)))).toEqual(["accounts", "activity"]);
  time.now += MINUTE;
  const next = await scan(page, code());
  expect(await hears(() => finish(page, next()))).toEqual(["activity"]);
  time.now += MINUTE;
  expect(await hears(() => page.call("POST", `${URL_}/off`, { account: page.me(), password: PASSWORD, code: next() }))).toEqual(["accounts", "activity"]);
});

test("a secret counts only for the session that started it, for ten minutes, once", async () => {
  const { as, scan, time, kinds } = await filled();
  const [page, other] = [await as("mira"), await as("mira")];
  const code = await scan(page);
  expect(await finish(other, code())).toEqual(EXPIRED);
  time.now += 10 * MINUTE;
  expect(await finish(page, code())).toEqual(EXPIRED);
  const next = await scan(page);
  expect(await finish(page, code())).toEqual([200, null]);
  const answers = await Promise.all([finish(page, next()), finish(page, next())]);
  expect(answers.map(([answer]) => answer).sort()).toEqual([200, 401]);
  expect(kinds()).toEqual(["twoFactorOn"]);
});

test("nobody can guess the first code: five are free, then even the right one waits, also for a new secret", async () => {
  const { app, as, scan, time } = await filled(true);
  const page = await as("mira");
  const thief = browser(app, new Map(page.cookies), page.me());
  // Nothing waits, so nothing counts.
  for (let i = 0; i < 6; i++) expect(await finish(thief, "000000")).toEqual(EXPIRED);
  await scan(page);
  for (let i = 0; i < 5; i++) expect(await finish(thief, "000000")).toEqual([200, null]);
  const code = await scan(page);
  expect(await finish(thief, code())).toEqual([429, { error: "wait", waitFor: MINUTE }]);
  // The questions for the password go on.
  expect(await page.call("POST", "/api/session/confirm", { account: page.me(), password: PASSWORD })).toEqual([200, 10 * MINUTE]);
  time.now += MINUTE;
  expect((await finish(page, code()))[1]).toHaveLength(10);
});

test("off, new recovery codes and set up again need password and code, and change nothing without", async () => {
  const { as, turnOn, db } = await filled();
  const page = await as("mira");
  const { code, codes } = await turnOn(page);
  const state = () => ["twoFactor", "recoveryCodes", "twoFactorSetups", "secrets"].map((table) => db.prepare(`SELECT * FROM ${table}`).all());
  const before = state();
  for (const what of ["", "/off", "/codes"]) {
    for (const [password, typed] of [[PASSWORD], [PASSWORD, "000000"], [PASSWORD, code()], ["wrong", code(1)], ["wrong", codes[0]]]) {
      expect([what, ...(await page.call("POST", URL_ + what, { account: page.me(), password, code: typed }))]).toEqual([what, 200, null]);
    }
  }
  expect(state()).toEqual(before);
});

test("new recovery codes end the old ones, and off ends everything", async () => {
  const { as, turnOn, db, kinds, time, open } = await filled();
  const page = await as("mira");
  const { code, codes } = await turnOn(page);
  const [, next] = await page.call("POST", `${URL_}/codes`, { account: page.me(), password: PASSWORD, code: codes[0] }) as unknown as [number, string[]];
  expect([next.length, next.some((each) => codes.includes(each)), await own(page)]).toEqual([10, false, { on: true, codesLeft: 10 }]);
  const off = (typed: string) => page.call("POST", `${URL_}/off`, { account: page.me(), password: PASSWORD, code: typed });
  time.now += MINUTE;
  expect([await off(codes[1]), await off(code())]).toEqual([[200, null], [200, 10 * MINUTE]]);
  expect([await own(page), ["twoFactor", "recoveryCodes"].map((table) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()), db.prepare("SELECT purpose FROM secrets").pluck().all()]).toEqual([{ on: false, codesLeft: 0 }, [0, 0], ["check"]]);
  expect(kinds()).toEqual(["twoFactorOn", "recoveryCodeUsed", "recoveryCodesMade", "passwordWrong", "twoFactorOff"]);
  for (const what of ["off", "codes"]) expect(await page.call("POST", `${URL_}/${what}`, { account: page.me(), password: PASSWORD })).toEqual([404, { error: "unknown" }]);
  expect((await open().signIn("mira")).json().status).toBe("signedIn");
});

test("set up again keeps the old app until the new one had its first code", async () => {
  const { as, turnOn, scan, kinds, time, open } = await filled();
  const page = await as("mira");
  const { code } = await turnOn(page);
  time.now += MINUTE;
  const next = await scan(page, code());
  const enter = async (typed: string) => {
    const other = open();
    await other.signIn("mira");
    return (await other.call("POST", "/api/session/code", { code: typed }))[1] === null ? "wrong" : other;
  };
  expect(await enter(next())).toBe("wrong");
  const other = await enter(code(1)) as Page;
  expect(await status(other)).toBe("signedIn");
  expect((await finish(page, next()))[1]).toHaveLength(10);
  expect([await status(other), await enter(code(1)), kinds()]).toEqual(["signedOut", "wrong", ["twoFactorOn", "twoFactorAgain"]]);
});

test("a secret, a code or a ticket is nowhere in the database or the log in plain", async () => {
  const { as, open, db, parts } = await filled();
  const page = await as("mira");
  const [, waiting] = await start(page) as unknown as [number, { secret: string }];
  const secret = bytesOf(waiting.secret);
  const plain = [secret.toString("latin1"), waiting.secret, secret.toString("base64"), secret.toString("hex")];
  const bytes = () => db.serialize().toString("latin1");
  for (const each of plain) expect(bytes()).not.toContain(each);
  const [, codes] = await finish(page, codeAt(secret, stepAt(parts.clock()))) as unknown as [number, string[]];
  const other = open();
  await other.signIn("mira");
  plain.push(other.cookies.get("specula-ticket")!, ...codes, ...codes.map((code) => code.replaceAll("-", "")));
  for (const each of plain) expect(bytes()).not.toContain(each);
  await other.call("POST", "/api/session/code", { code: codes[0] });
  const log = JSON.stringify(db.prepare("SELECT * FROM activity").all());
  for (const each of plain) expect(log).not.toContain(each);
});
