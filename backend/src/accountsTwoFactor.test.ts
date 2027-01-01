import { expect, test } from "vitest";
import type { Account } from "../../shared/contract.ts";
import { browser, filledApp, withTwoFactor } from "./testAccounts.ts";

const MINUTE = 60_000;
type Page = ReturnType<typeof browser>;
const status = async (page: Page) => (await page.send("GET", "/api/session")).json().status;

async function filled() {
  const time = { now: Date.UTC(2026, 11, 27) };
  const all = await filledApp({ clock: () => time.now });
  const { db } = all.parts;
  const as = async (name: string, code?: string) => {
    const page = all.open();
    await page.signIn(name);
    if (code) await page.send("POST", "/api/session/code", { code });
    return page;
  };
  const on = () => db.prepare("SELECT name FROM twoFactor JOIN accounts ON id = account ORDER BY name").pluck().all();
  const reset = (page: Page, id: string) => page.call("DELETE", `/api/accounts/${id}/two-factor`);
  const log = () => db.prepare("SELECT kind, name, details FROM activity WHERE kind <> 'signIn'").raw().all();
  return { ...all, db, time, as, on, reset, log };
}

test("an admin sees who has two-factor on, and nobody else is told", async () => {
  const { as, parts, ids } = await filled();
  withTwoFactor(parts, ids.mira);
  const listed = (await (await as("adam")).send("GET", "/api/accounts")).json() as Account[];
  expect(listed.map((account) => [account.name, account.twoFactor, "twoFactor" in account])).toEqual([["olivia", undefined, false], ["adam", undefined, false], ["mira", true, true], ["jonas", undefined, false]]);
  expect(await (await as("jonas")).call("GET", "/api/accounts")).toEqual([403, { error: "forbidden" }]);
});

test("a reset turns it off, ends every session, ticket and known browser of that account and is in the log", async () => {
  const { as, parts, ids, on, reset, log, db, open } = await filled();
  const { code } = withTwoFactor(parts, ids.mira);
  withTwoFactor(parts, ids.jonas);
  const [mira, waiting, adam] = [await as("mira", code()), await as("mira"), await as("adam")];
  expect(await reset(adam, ids.mira)).toEqual([204, ""]);
  expect([on(), await status(mira), await status(adam)]).toEqual([["jonas"], "signedOut", "signedIn"]);
  expect(await waiting.call("POST", "/api/session/code", { code: code(1) })).toEqual([409, { error: "expired" }]);
  expect(db.prepare("SELECT count(*) FROM knownBrowsers WHERE account = ?").pluck().get(ids.mira)).toBe(0);
  expect(db.prepare("SELECT purpose FROM secrets ORDER BY purpose").pluck().all()).toEqual(["check", `twoFactor ${ids.jonas}`]);
  // The password alone is enough again.
  expect((await open().signIn("mira")).json().status).toBe("signedIn");
  // A second one does nothing and ends nothing.
  const again = await as("mira");
  expect([await reset(adam, ids.mira), await status(again), log()]).toEqual([[204, ""], "signedIn", [["twoFactorReset", "adam", '{"account":"mira"}']]]);
});

test("the open pages of admins hear of a reset, and of none that changed nothing", async () => {
  const { as, parts, ids, reset } = await filled();
  withTwoFactor(parts, ids.mira);
  const [adam, olivia] = [await as("adam"), await (await as("olivia")).listen()];
  const before = olivia.heard().length;
  for (const id of [ids.mira, ids.mira, ids.jonas]) expect(await reset(adam, id)).toEqual([204, ""]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(olivia.heard().slice(before)).toEqual([{ type: "accounts" }, { type: "activity" }]);
});

test("an admin who loses the right while the call is on the way resets nothing and learns nothing", async () => {
  const { app, as, parts, ids, on, reset, db } = await filled();
  let act = () => {};
  app.addHook("preHandler", async () => act());
  withTwoFactor(parts, ids.mira);
  const adam = await as("adam");
  act = () => void db.prepare("UPDATE accounts SET admin = 0 WHERE id = ?").run(ids.adam);
  for (const id of [ids.mira, ids.jonas, "x"]) {
    db.prepare("UPDATE accounts SET admin = 1 WHERE id = ?").run(ids.adam);
    expect(await reset(adam, id)).toEqual([403, { error: "forbidden" }]);
  }
  expect(on()).toEqual(["mira"]);
});

test("never for the owner, oneself or an id that is not there, and only right after the password", async () => {
  const { as, parts, ids, on, reset, time, db } = await filled();
  const codes = Object.fromEntries(Object.entries(ids).map(([name, id]) => [name, withTwoFactor(parts, id).code]));
  const [adam, olivia, mira] = [await as("adam", codes.adam()), await as("olivia", codes.olivia()), await as("mira", codes.mira())];
  expect(await reset(adam, ids.olivia)).toEqual([403, { error: "forbidden" }]);
  expect(await reset(adam, ids.adam)).toEqual([403, { error: "forbidden" }]);
  expect(await reset(olivia, ids.olivia)).toEqual([403, { error: "forbidden" }]);
  expect(await reset(mira, ids.jonas)).toEqual([403, { error: "forbidden" }]);
  for (const id of ["x", "__proto__", "%00"]) expect(await reset(adam, id)).toEqual([404, { error: "unknown" }]);
  time.now += 11 * MINUTE;
  expect(await reset(adam, ids.jonas)).toEqual([403, { error: "confirm" }]);
  expect(on()).toHaveLength(4);
  await olivia.call("POST", "/api/session/confirm", { account: olivia.me(), password: "correct-horse-battery", code: codes.olivia() });
  expect([await reset(olivia, ids.adam), on()]).toEqual([[204, ""], ["jonas", "mira", "olivia"]]);
  // A new password from an admin leaves it on: they know the password then, but not the code.
  await adam.signIn("adam");
  expect(await adam.call("PATCH", `/api/accounts/${ids.jonas}`, { password: "another-fine-horse" })).toEqual([204, ""]);
  expect(on()).toContain("jonas");
  // A removed account leaves no secret.
  expect(await adam.call("DELETE", `/api/accounts/${ids.jonas}`)).toEqual([204, ""]);
  expect(db.prepare("SELECT count(*) FROM secrets WHERE purpose LIKE '%' || ?").pluck().get(ids.jonas)).toBe(0);
});
