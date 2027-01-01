import { expect, test } from "vitest";
import { browser, filledApp, PASSWORD, withTwoFactor } from "../testAccounts.ts";
import { createLimits } from "./limits.ts";
import { createPasswords, type Passwords } from "./passwords.ts";
import { codesLeft } from "./twoFactor.ts";

const NEXT = "another-fine-horse";
const MINUTE = 60_000;
type Page = ReturnType<typeof browser>;

/** Someone with two-factor on at an open session whose password is 11 minutes old. during: what happens while scrypt runs. */
async function filled(name: "olivia" | "mira" = "mira", limited = false) {
  const time = { now: Date.UTC(2026, 11, 27) };
  const real = createPasswords({ N: 16, r: 1, p: 1 });
  const slow = { during: () => {}, ran: 0 };
  const after = async <T>(work: Promise<T>) => {
    const result = await work;
    slow.ran++;
    slow.during();
    return result;
  };
  const passwords: Passwords = { ...real, check: (...given) => after(real.check(...given)), hash: (...given) => after(real.hash(...given)) };
  const all = await filledApp({ clock: () => time.now, passwords, ...(limited && { limits: createLimits(() => time.now) }) });
  const page = all.open();
  await page.signIn(name);
  const { code, recovery } = withTwoFactor(all.parts, all.ids[name]);
  time.now += 11 * MINUTE;
  slow.ran = all.tries.length = 0;
  const { db } = all.parts;
  const state = () => ["SELECT id, hash, admin, ownPassword FROM accounts", "SELECT * FROM owner", "SELECT id, tokenHash, confirmedAt FROM sessions", "SELECT * FROM twoFactor", "SELECT * FROM recoveryCodes"].map((sql) => db.prepare(sql).all());
  const kinds = () => db.prepare("SELECT kind FROM activity WHERE kind NOT IN ('signIn', 'passwordWrong') ORDER BY id").pluck().all();
  return { ...all, page, time, slow, code, recovery, state, kinds, db };
}
const confirm = (page: Page, code?: string, password = PASSWORD) => page.call("POST", "/api/session/confirm", { account: page.me(), password, code });
const change = (page: Page, code?: string, current = PASSWORD, next = NEXT) => page.call("POST", "/api/session/password", { account: page.me(), current, next, code });

test("without a right code the right password does nothing in any question, and the answer is that of a wrong password", async () => {
  const { page, code, recovery, state, ids, time } = await filled("olivia");
  await confirm(page, code());
  time.now += 11 * MINUTE;
  const before = state();
  const handOver = (typed?: string, password = PASSWORD) => page.call("POST", "/api/owner", { id: ids.adam, password, code: typed });
  for (const ask of [confirm, change, handOver] as ((...given: never[]) => Promise<unknown>)[]) {
    const send = ask === handOver ? handOver : (typed?: string, password?: string) => (ask as typeof confirm)(page, typed, password);
    const used = code(-22);
    for (const typed of [undefined, "", "000000", used, code(-2), "AAAA-AAAA-AAAA-AAAA", PASSWORD]) expect(await send(typed), String(typed)).toEqual([200, null]);
    // A wrong password with a right code uses none up.
    for (const typed of [code(), recovery[0]]) expect(await send(typed, "wrong")).toEqual([200, null]);
  }
  expect(state()).toEqual(before);
});

test("password and code together confirm, change the password and hand over, each code once", async () => {
  const { page, code, recovery, ids, kinds, db } = await filled("olivia");
  expect([await confirm(page, code()), await confirm(page, code())]).toEqual([[200, 10 * MINUTE], [200, null]]);
  expect(await change(page, code(1))).toEqual([200, 10 * MINUTE]);
  expect(await page.call("POST", "/api/owner", { id: ids.adam, password: NEXT, code: recovery[0] })).toEqual([200, 10 * MINUTE]);
  expect([kinds(), codesLeft(db, ids.olivia)]).toEqual([["passwordChanged", "recoveryCodeUsed", "handedOver"], 9]);
  expect(await confirm(page, recovery[0], NEXT)).toEqual([200, null]);
});

test("the same code twice at once counts once", async () => {
  const { page, app, parts, ids, code, recovery } = await filled();
  const other = browser(app, new Map(), ids.mira);
  other.cookies.set("specula", parts.sessions.change(({ open }) => open(ids.mira, { address: "192.0.2.1", userAgent: "" })).token);
  for (const typed of [code(), recovery[0]]) {
    const answers = await Promise.all([confirm(page, typed), confirm(other, typed)]);
    expect(answers.map(([, left]) => left).sort()).toEqual([10 * MINUTE, null]);
  }
});

test("without two-factor a code that comes along means nothing, and a body of a wrong form is refused", async () => {
  const { open, page, slow } = await filled();
  const jonas = open();
  await jonas.signIn("jonas");
  expect(await confirm(jonas, "000000")).toEqual([200, 10 * MINUTE]);
  slow.ran = 0;
  for (const code of [123456, null, ["123456"], "1".repeat(1001)]) expect(await page.call("POST", "/api/session/confirm", { account: page.me(), password: PASSWORD, code })).toEqual([400, { error: "invalid" }]);
  expect(slow.ran).toBe(0);
});

test("the new password that is the old one tells nothing without the code, and the code that came with it is used up", async () => {
  const { page, code, slow } = await filled();
  expect(await change(page, "000000", PASSWORD, PASSWORD)).toEqual([200, null]);
  // Neither does the time: nothing is hashed.
  expect([await change(page, "000000"), slow.ran]).toEqual([[200, null], 2]);
  expect(await change(page, code(), PASSWORD, PASSWORD)).toEqual([400, { error: "same" }]);
  expect(await confirm(page, code())).toEqual([200, null]);
});

test("a session that ends, a new password or a two-factor that comes while scrypt runs changes nothing and uses no code up", async () => {
  const { page, parts, code, slow, db, ids, open } = await filled();
  const hashOf = db.prepare<[string], string>("SELECT hash FROM accounts WHERE id = ?").pluck();
  const setHash = (id: string, hash: string) => void db.prepare("UPDATE accounts SET hash = ? WHERE id = ?").run(hash, id);
  const lastStep = () => db.prepare("SELECT lastStep FROM twoFactor WHERE account = ?").pluck().get(ids.mira);
  const hash = hashOf.get(ids.mira)!;
  slow.during = () => setHash(ids.mira, "another");
  expect([await confirm(page, code()), lastStep()]).toEqual([[200, null], -1]);
  setHash(ids.mira, hash);
  slow.during = () => parts.sessions.change(({ end }) => end({ account: ids.mira }));
  expect([await confirm(page, code()), lastStep()]).toEqual([[401, { error: "signedOut" }], -1]);
  slow.during = () => {};
  const jonas = open();
  await jonas.signIn("jonas");
  const own = hashOf.get(ids.jonas)!;
  for (const comes of [() => void withTwoFactor(parts, ids.jonas), () => setHash(ids.jonas, "another")]) {
    // While the old password is checked, then while the new one is hashed.
    for (const at of [1, 2]) {
      let runs = 0;
      slow.during = () => void (++runs === at && comes());
      expect([at, await change(jonas)]).toEqual([at, [200, null]]);
      db.prepare("DELETE FROM twoFactor WHERE account = ?").run(ids.jonas);
      setHash(ids.jonas, own);
    }
  }
  slow.during = () => {};
  expect(await change(jonas)).toEqual([200, 10 * MINUTE]);
});

test("the wait is the same whichever of the two was wrong, a recovery code gets around that of the codes, and the twentieth ends the session", async () => {
  const waits: unknown[] = [];
  for (const wrong of ["password", "code"]) {
    const { page, code, recovery, time } = await filled("mira", true);
    const attempt = () => (wrong === "code" ? confirm(page, "000000") : confirm(page, code(), "wrong"));
    const seen: unknown[] = [];
    for (let i = 0; i < 6; i++) seen.push(await attempt());
    time.now += 2000;
    seen.push((await confirm(page, recovery[0]))[0], await attempt());
    time.now += 5 * 60 * MINUTE;
    for (let i = 0; i < 19; i++, time.now += 60 * MINUTE) seen.push(await attempt());
    waits.push(seen);
  }
  expect(waits[1]).toEqual(waits[0]);
  expect((waits[0] as unknown[]).slice(4)).toEqual([[200, null], [429, { error: "wait", waitFor: MINUTE }], 200, ...Array(19).fill([200, null]), [401, { error: "signedOut" }]]);
});
