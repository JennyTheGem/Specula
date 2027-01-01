import { expect, onTestFinished, test, vi } from "vitest";
import { buildApp } from "../app.ts";
import { newToken } from "../http/cookies.ts";
import { browser, filledApp, filler, openLimits, PASSWORD, withTwoFactor } from "../testAccounts.ts";
import { testParts } from "../testParts.ts";
import { createLimits } from "./limits.ts";
import { createPasswords } from "./passwords.ts";
import { clearOld } from "./tickets.ts";
import { turnOff } from "./twoFactor.ts";

const NEXT = "another-fine-horse";
const MINUTE = 60_000;
type Page = ReturnType<typeof browser>;
const send = (page: Page, code: string) => page.call("POST", "/api/session/code", { code });
const status = async (page: Page) => (await page.send("GET", "/api/session")).json().status;
const EXPIRED = [409, { error: "expired" }];

/** The filled app where mira has two-factor on. limited: with the real limits, on the same clock. */
async function filled(limited = false) {
  const time = { now: Date.UTC(2026, 11, 27) };
  const all = await filledApp({ clock: () => time.now, ...(limited && { limits: createLimits(() => time.now) }) });
  const { db } = all.parts;
  const kinds = () => db.prepare("SELECT kind, name, count FROM activity ORDER BY id").raw().all().map((row) => (row as unknown[]).filter((part) => part !== null).join(" "));
  const count = (table: string) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get();
  /** A browser that typed the right password. */
  const waiting = async (page = all.open()) => {
    expect((await page.signIn("mira")).json()).toEqual({ status: "code", expiresIn: 5 * MINUTE });
    return page;
  };
  return { ...all, ...withTwoFactor(all.parts, all.ids.mira), db, time, kinds, count, waiting };
}

test("the right password alone opens, ends and remembers nothing", async () => {
  const { open, app, kinds, count, tries, waiting } = await filled();
  const page = open();
  await page.signIn("jonas");
  const [before, known] = [page.cookies.get("specula"), page.cookies.get("specula-known")];
  const answer = await page.signIn("mira");
  expect([answer.headers["set-cookie"]].flat().map((line) => line?.replace(/=[\w-]{43};/, "=token;"))).toEqual(["specula-ticket=token; Max-Age=300; Path=/; HttpOnly; SameSite=Strict"]);
  expect([page.cookies.get("specula"), page.cookies.get("specula-known"), await status(page)]).toEqual([before, known, "signedIn"]);
  expect([count("sessions"), count("knownBrowsers"), kinds(), tries.map(({ outcome }) => outcome)]).toEqual([1, 1, ["signIn jonas"], ["finished", "right"]]);
  // The ticket is good for the code only, under every name.
  const alone = await waiting();
  const ticket = alone.cookies.get("specula-ticket")!;
  for (const cookies of [alone.cookies, new Map([["specula", ticket], ["specula-known", ticket]])]) {
    const thief = browser(app, new Map(cookies));
    expect(await status(thief)).toBe("signedOut");
    const calls: [method: "GET" | "POST" | "DELETE", url: string, body?: object][] = [["GET", "/api/sessions"], ["DELETE", "/api/sessions"], ["GET", "/api/accounts"], ["GET", "/api/activity"], ["POST", "/api/session/confirm", { password: PASSWORD }], ["POST", "/api/session/password", { current: PASSWORD, next: NEXT }]];
    for (const [method, url, body] of calls) expect([url, ...(await thief.call(method, url, body))]).toEqual([url, 401, { error: "signedOut" }]);
  }
});

test("the code signs in, ends the session from before and remembers the browser", async () => {
  const { open, app, code, kinds, ids, parts, waiting } = await filled();
  const page = open();
  await page.signIn("jonas");
  const last = new Map(page.cookies);
  await waiting(page);
  const answer = await page.send("POST", "/api/session/code", { code: code() });
  expect(answer.json()).toEqual({ status: "signedIn", account: { id: ids.mira, name: "mira", admin: false, ownPassword: true, twoFactor: true, servers: { survival: "moderator" } }, confirmedFor: 10 * MINUTE });
  expect([answer.headers["set-cookie"]].flat().map((line) => line?.replace(/=[\w-]{43};/, "=token;"))).toEqual(["specula-ticket=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict", "specula=token; Max-Age=2592000; Path=/; HttpOnly; SameSite=Strict", "specula-known=token; Max-Age=7776000; Path=/; HttpOnly; SameSite=Strict"]);
  expect([await status(page), await status(browser(app, last)), kinds()]).toEqual(["signedIn", "signedOut", ["signIn jonas", "signIn mira"]]);
  expect(parts.sessions.knownBrowser(page.cookies.get("specula-known")!, ids.mira)).not.toBeNull();
  // Known, and still asked for the code.
  await waiting(page);
});

test("a wrong password says nothing about two-factor", async () => {
  const { open } = await filled();
  const tell = async (name: string) => {
    const { statusCode, body, headers } = await open().send("POST", "/api/session", { name, password: "wrong" });
    return [statusCode, body, { ...headers, date: "" }];
  };
  const answers = [await tell("mira"), await tell("jonas"), await tell("nobody")];
  expect(answers[0].slice(0, 2)).toEqual([200, "null"]);
  expect(answers).toEqual(Array(3).fill(answers[0]));
});

test("a code and a ticket count once, also at once", async () => {
  const { app, count, code, recovery, waiting, time } = await filled();
  const outcome = (answers: Awaited<ReturnType<typeof send>>[]) => answers.map(([, body]) => (body as { status?: string } | null)?.status ?? (body as { error?: string } | null)?.error ?? "wrong").sort();
  for (const typed of [() => code(), () => recovery[0]]) {
    time.now += 2 * MINUTE;
    const [one, two] = [await waiting(), await waiting()];
    const before = count("sessions") as number;
    expect(outcome(await Promise.all([send(one, typed()), send(two, typed())]))).toEqual(["signedIn", "wrong"]);
    expect(count("sessions")).toBe(before + 1);
  }
  const page = await waiting();
  const copy = browser(app, new Map(page.cookies));
  expect(outcome(await Promise.all([send(page, recovery[1]), send(copy, recovery[2])]))).toEqual(["expired", "signedIn"]);
  // An older code than the last one.
  time.now += 2 * MINUTE;
  expect((await send(await waiting(), code()))[0]).toBe(200);
  expect(await send(await waiting(), code(-1))).toEqual([200, null]);
});

test("a ticket is over after five wrong codes, five minutes, a clock set back and whatever ends the account's sessions", async () => {
  const { app, parts, db, code, time, ids, waiting, fill } = await filled();
  const { change } = parts.sessions;
  const other = await parts.passwords.hash(NEXT, "known");
  const over: Record<string, (page: Page) => unknown> = {
    "five wrong ones": async (page) => {
      for (let i = 0; i < 5; i++) expect(await send(page, "000000")).toEqual([200, null]);
    },
    "five minutes": () => (time.now += 5 * MINUTE),
    "a clock set back": () => (time.now -= 1),
    "all sessions end": () => change(({ end }) => end({ account: ids.mira })),
    "the other sessions end": () => change(({ end }) => end({ account: ids.mira, except: "x" })),
    "a new password past the sessions": () => db.prepare("UPDATE accounts SET hash = ? WHERE id = ?").run(other, ids.mira),
    "another sign in from here": async (page) => waiting(browser(app, new Map(page.cookies))),
    "two-factor off": () => turnOff(db, ids.mira),
    "the account is gone": () => db.prepare("DELETE FROM accounts WHERE id = ?").run(ids.mira),
  };
  const hash = db.prepare("SELECT hash FROM accounts WHERE id = ?").pluck().get(ids.mira);
  let now = code;
  for (const [what, happens] of Object.entries(over)) {
    db.prepare("UPDATE accounts SET hash = ? WHERE id = ?").run(hash, ids.mira);
    const page = await waiting();
    await happens(page);
    expect([what, ...(await send(page, now()))]).toEqual([what, ...EXPIRED]);
    expect(page.cookies.has("specula-ticket")).toBe(false);
    if (what === "two-factor off") now = withTwoFactor(parts, ids.mira).code;
  }
  await fill.account("mira");
  // A minute less, and four wrong ones, and it still works.
  const { code: next } = withTwoFactor(parts, db.prepare<[], string>("SELECT id FROM accounts WHERE name = 'mira'").pluck().get()!);
  const page = await waiting();
  for (let i = 0; i < 4; i++) await send(page, "000000");
  time.now += 5 * MINUTE - 1;
  expect((await send(page, next()))[1]).toMatchObject({ status: "signedIn" });
});

test("without a ticket, with an invented one or before the setup there is nothing to send a code to", async () => {
  const { open, tries } = await filled();
  const page = open();
  expect(await send(page, "000000")).toEqual(EXPIRED);
  page.cookies.set("specula-ticket", newToken());
  expect(await send(page, "000000")).toEqual(EXPIRED);
  for (const body of [{}, { code: 123456 }, { code: "1", name: "mira" }, { code: null }, { code: "1".repeat(1001) }]) expect(await page.call("POST", "/api/session/code", body)).toEqual([400, { error: "invalid" }]);
  expect(tries).toEqual([]);
  expect(await send(browser(buildApp(testParts())), "000000")).toEqual(EXPIRED);
});

test("a day of password, wrong code, password: at most 40 codes are checked, and a recovery code still works", async () => {
  const { open, app, time, code, recovery } = await filled(true);
  const old = open();
  await old.signIn("mira");
  await send(old, code());
  const end = time.now + 24 * 60 * MINUTE;
  let checked = 0;
  // Back at the very moment the wait is over: nobody gets more out of a day.
  while (time.now < end && checked <= 40) {
    const page = open();
    expect((await page.signIn("mira")).json().status).toBe("code");
    const [answer, body] = await send(page, "000000");
    if (answer === 200) checked++;
    else {
      expect([answer, body]).toEqual([429, { error: "wait", waitFor: expect.any(Number) }]);
      time.now += (body as { waitFor: number }).waitFor;
    }
  }
  expect(checked).toBeGreaterThan(20);
  expect(checked).toBeLessThanOrEqual(40);
  // The right code of a stranger waits too, that of a known browser does not.
  const page = open();
  await page.signIn("mira");
  await send(page, "000000");
  expect((await send(page, code()))[0]).toBe(429);
  const familiar = browser(app, new Map([["specula-known", old.cookies.get("specula-known")!]]));
  await familiar.signIn("mira");
  expect((await send(familiar, code()))[1]).toMatchObject({ status: "signedIn" });
  expect((await send(page, recovery[0]))[1]).toMatchObject({ status: "signedIn" });
  // That finished one cleared the wait.
  time.now += MINUTE;
  const next = open();
  await next.signIn("mira");
  expect((await send(next, code()))[1]).toMatchObject({ status: "signedIn" });
});

test("a ticket that ends without a right code is one entry in ten minutes, also when no code was tried", async () => {
  const { parts, kinds, time, waiting, code, db, ids } = await filled();
  const page = await waiting();
  await send(page, "000000");
  clearOld(parts);
  expect(kinds()).toEqual([]);
  time.now += 5 * MINUTE;
  await waiting();
  clearOld(parts);
  expect(kinds()).toEqual(["codeMissing mira 1"]);
  parts.sessions.change(({ end }) => end({ account: ids.mira }));
  clearOld(parts);
  expect([kinds(), db.prepare("SELECT count(*) FROM tickets").pluck().get()]).toEqual([["codeMissing mira 2"], 0]);
  time.now += 10 * MINUTE;
  for (let i = 0; i < 5; i++) await send(page, "000000");
  await waiting(page);
  for (let i = 0; i < 5; i++) await send(page, "000000");
  expect(kinds()).toEqual(["codeMissing mira 2", "codeMissing mira 1"]);
  await waiting(page);
  await send(page, code());
  clearOld(parts);
  expect(kinds().slice(2)).toEqual(["signIn mira"]);
});

test("old tickets and secrets that wait are cleared every minute, and an error on the way stops nothing", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  onTestFinished(() => void vi.useRealTimers());
  const { app, time, waiting, kinds, db, ids, count } = await filled();
  await waiting();
  time.now += 10 * MINUTE;
  db.exec("CREATE TRIGGER full BEFORE INSERT ON activity BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  const warned = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
  onTestFinished(() => warned.mockRestore());
  vi.advanceTimersByTime(MINUTE);
  expect([warned.mock.calls.length, kinds(), count("tickets")]).toEqual([1, [], 1]);
  db.exec("DROP TRIGGER full");
  vi.advanceTimersByTime(MINUTE);
  expect([kinds(), count("tickets")]).toEqual([["codeMissing mira 1"], 0]);
  db.exec(`INSERT INTO sessions VALUES ('s', x'${"00".repeat(32)}', '${ids.jonas}', 0, 0, 0, '', NULL, NULL); INSERT INTO twoFactorSetups VALUES ('${ids.jonas}', 's', ${time.now - 10 * MINUTE})`);
  vi.advanceTimersByTime(MINUTE);
  expect(count("twoFactorSetups")).toBe(0);
  await app.close();
  expect(vi.getTimerCount()).toBe(0);
});

test("a password with old settings gets its new hash with the first step, and the ticket goes with it", async () => {
  const { db, ids, waiting, code } = await filled();
  const old = await createPasswords({ N: 8, r: 1, p: 1 }).hash(PASSWORD, "known");
  db.prepare("UPDATE accounts SET hash = ? WHERE id = ?").run(old, ids.mira);
  const page = await waiting();
  expect(db.prepare("SELECT hash FROM accounts WHERE id = ?").pluck().get(ids.mira)).toMatch(/^scrypt\$16\$/);
  expect((await send(page, code()))[1]).toMatchObject({ status: "signedIn" });
});

test("with a password that someone else set the code comes first, then the own password with the next code", async () => {
  const { db, code, waiting, ids } = await filled();
  db.prepare("UPDATE accounts SET ownPassword = 0 WHERE id = ?").run(ids.mira);
  const page = await waiting();
  expect((await send(page, code()))[1]).toMatchObject({ status: "signedIn", account: { ownPassword: false, twoFactor: true } });
  expect(await page.call("GET", "/api/sessions")).toEqual([403, { error: "mustChangePassword" }]);
  const change = (typed?: string) => page.call("POST", "/api/session/password", { account: page.me(), current: PASSWORD, next: NEXT, code: typed });
  expect([await change(), await change(code()), await change(code(1))]).toEqual([[200, null], [200, null], [200, 10 * MINUTE]]);
  expect((await page.call("GET", "/api/sessions"))[0]).toBe(200);
});

test("over https the ticket has the safe name", async () => {
  const parts = testParts({ limits: openLimits().limits, config: { https: true } });
  withTwoFactor(parts, await filler(parts).account("olivia", { owner: true }));
  const answer = await browser(buildApp(parts)).signIn("olivia");
  expect(String(answer.headers["set-cookie"])).toMatch(/^__Host-specula-ticket=[\w-]{43}; Max-Age=300; Path=\/; HttpOnly; SameSite=Strict; Secure$/);
});
