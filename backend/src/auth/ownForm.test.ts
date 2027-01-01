import { expect, test } from "vitest";
import { buildApp } from "../app.ts";
import { filledApp, PASSWORD } from "../testAccounts.ts";
import { testParts } from "../testParts.ts";
import type { RouteAccess } from "./gate.ts";
import { createLimits } from "./limits.ts";
import { createPasswords, type Passwords } from "./passwords.ts";
import { codeAt, stepAt } from "./totp.ts";

const MINUTE = 60_000;
const THEIRS = "someone-elses-horse";
const NEXT = "another-fine-horse";
const OTHER = [409, { error: "otherAccount" }];

/** Two owners who share a browser: cora opened the forms, then dora signed in with the same cookies. cora is still signed in on her phone. */
async function filled() {
  const time = { now: Date.UTC(2026, 11, 27) };
  const real = createPasswords({ N: 16, r: 1, p: 1 });
  const slow = { ran: 0, during: () => {} };
  const after = async <T>(work: Promise<T>) => {
    const result = await work;
    slow.ran++;
    slow.during();
    return result;
  };
  const passwords: Passwords = { ...real, check: (...given) => after(real.check(...given)), hash: (...given) => after(real.hash(...given)) };
  const all = await filledApp({ clock: () => time.now, passwords, limits: createLimits(() => time.now) });
  const { db } = all.parts;
  const cora = await all.fill.account("cora", { coOwner: true });
  const dora = await all.fill.account("dora", { coOwner: true, password: THEIRS });
  const [page, phone] = [all.open(), all.open()];
  await phone.signIn("cora");
  await page.signIn("cora");
  await page.signIn("dora", THEIRS);
  slow.ran = 0;
  const state = () => ["accounts", "owner", "sessions", "knownBrowsers", "twoFactor", "twoFactorSetups", "recoveryCodes", "secrets", "tickets", "activity"].map((table) => db.prepare(`SELECT * FROM ${table}`).all());
  return { ...all, db, time, slow, cora, dora, page, phone, state };
}

/** Every form of the own account, besides whom it is about. */
const formsOf = (password: string, code = "000000"): [url: string, body: object][] => [
  ["/api/session/confirm", { password }],
  ["/api/session/password", { current: password, next: NEXT }],
  ["/api/session/two-factor", { password }],
  ["/api/session/two-factor/finish", { code }],
  ["/api/session/two-factor/off", { password }],
  ["/api/session/two-factor/codes", { password }],
  ["/api/owners/giveUp", { password }],
];

test("a form of the last person sent with the next one's cookie is refused before any work, and no try counts for either", async () => {
  const { page, phone, cora, dora, slow, state } = await filled();
  const before = state();
  for (const password of [PASSWORD, THEIRS, "wrong"]) {
    // More often than wrong tries are free, or than a session stands.
    for (const [url, body] of formsOf(password)) for (let i = 0; i < 21; i++) expect([url, ...(await page.call("POST", url, { account: cora, ...body }))]).toEqual([url, ...OTHER]);
  }
  expect([state(), slow.ran]).toEqual([before, 0]);
  const confirm = (one: typeof page, account: string, password: string) => one.call("POST", "/api/session/confirm", { account, password });
  for (const [one, account, password] of [[page, dora, THEIRS], [phone, cora, PASSWORD]] as const) {
    expect(await confirm(one, account, password)).toEqual([200, 10 * MINUTE]);
    for (let i = 0; i < 5; i++) expect(await confirm(one, account, "wrong")).toEqual([200, null]);
    expect(await confirm(one, account, "wrong")).toEqual([429, { error: "wait", waitFor: 1000 }]);
  }
});

test("the answer is the same whatever the signed-in account has, and for an account that is not there", async () => {
  const { page, cora } = await filled();
  for (const account of [cora, "nobody", "", "__proto__"]) for (const [url, body] of formsOf(THEIRS)) expect([url, ...(await page.call("POST", url, { account, ...body }))]).toEqual([url, ...OTHER]);
});

test("who may not use the route at all hears that first, also with someone else's form", async () => {
  const { page, fill, cora, slow, state, db } = await filled();
  const given = await fill.account("gil", { password: THEIRS });
  await fill.account("max", { password: THEIRS });
  await page.signIn("max", THEIRS);
  const before = state();
  expect(await page.call("POST", "/api/owners/giveUp", { account: cora, password: PASSWORD })).toEqual([403, { error: "forbidden" }]);
  expect(state()).toEqual(before);
  await page.signIn("gil", THEIRS);
  db.prepare("UPDATE accounts SET ownPassword = 0 WHERE id = ?").run(given);
  const then = state();
  slow.ran = 0;
  for (const [url, body] of formsOf(PASSWORD)) expect([url, ...(await page.call("POST", url, { account: cora, ...body }))]).toEqual([url, ...(url === "/api/session/password" ? OTHER : [403, { error: "mustChangePassword" }])]);
  expect([state(), slow.ran]).toEqual([then, 0]);
});

test("without an account, or with one that is no text, the body is a bad request, and the right one works everywhere", async () => {
  const { page, dora, slow, state, time } = await filled();
  const before = state();
  for (const [url, body] of formsOf(THEIRS)) for (const more of [{}, { account: 1 }, { account: null }, { account: [dora] }, { account: { id: dora } }]) expect([url, more, ...(await page.call("POST", url, { ...more, ...body }))]).toEqual([url, more, 400, { error: "invalid" }]);
  expect([state(), slow.ran]).toEqual([before, 0]);
  const account = page.me();
  expect(account).toBe(dora);
  const send = (url: string, body: object) => page.call("POST", url, { account, ...body });
  expect(await send("/api/session/confirm", { password: THEIRS })).toEqual([200, 10 * MINUTE]);
  expect(await send("/api/owners/giveUp", { password: THEIRS })).toEqual([200, 10 * MINUTE]);
  const [, { secret }] = await send("/api/session/two-factor", { password: THEIRS }) as unknown as [number, { secret: string }];
  const bits = [...secret].map((letter) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(letter).toString(2).padStart(5, "0")).join("");
  const code = () => codeAt(Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2))), stepAt(time.now));
  expect((await send("/api/session/two-factor/finish", { code: code() }))[1]).toHaveLength(10);
  time.now += MINUTE;
  expect((await send("/api/session/two-factor/codes", { password: THEIRS, code: code() }))[1]).toHaveLength(10);
  time.now += MINUTE;
  expect(await send("/api/session/two-factor/off", { password: THEIRS, code: code() })).toEqual([200, 10 * MINUTE]);
  expect(await send("/api/session/password", { current: THEIRS, next: NEXT })).toEqual([200, 10 * MINUTE]);
});

test("whose form it is counts again where the change is written, after everything slow", async () => {
  for (const at of [1, 2]) {
    const { page, db, cora, dora, slow } = await filled();
    const hashes = () => db.prepare("SELECT hash FROM accounts ORDER BY id").pluck().all();
    const before = hashes();
    slow.during = () => void (slow.ran === at && db.prepare("UPDATE sessions SET account = ? WHERE account = ?").run(cora, dora));
    expect([at, ...(await page.call("POST", "/api/session/password", { account: dora, current: THEIRS, next: NEXT })), slow.ran]).toEqual([at, ...OTHER, at]);
    expect(hashes()).toEqual(before);
  }
});

test("a route with only half of an ownForm stops the start", () => {
  const body = (...required: string[]) => ({ body: { type: "object", required, properties: {} } });
  const add = (ownForm: unknown, schema?: object) => () => buildApp(testParts()).post("/a", { config: { access: "account" as RouteAccess, ownForm: ownForm as true }, schema }, () => "in");
  for (const [ownForm, schema] of [[true, undefined], [true, body("password")], [undefined, body("account")], ["yes", body("account")], [false, body("password")]] as const) expect(add(ownForm, schema), JSON.stringify([ownForm, schema])).toThrow("needs both an ownForm");
  expect(add(true, body("account"))).not.toThrow();
});
