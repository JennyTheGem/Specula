import { expect, test } from "vitest";
import { OutsideError } from "./outside.ts";
import { browser, filledApp, PASSWORD } from "./testAccounts.ts";

const URL = "/api/session/minecraftName";
const PLAYERS = { Mossfox: "1", Birkenrinde: "2" };
const uuid = (last: string) => `00000000-0000-4000-8000-00000000000${last}`;

type Page = ReturnType<typeof browser>;

/** The filled app and a Mojang that knows two players. Its answer waits for late.act. */
async function filled() {
  const players = new Map(Object.entries(PLAYERS).map(([name, id]) => [name.toLowerCase(), { name, id: uuid(id).replaceAll("-", "") }]));
  const called: string[] = [];
  const late = { act: async () => {} };
  const all = await filledApp({
    outside: async (address) => {
      const name = address.split("/").at(-1)!;
      called.push(name);
      const player = players.get(name.toLowerCase());
      await late.act();
      return player ? Buffer.from(JSON.stringify(player)) : null;
    },
  });
  const { parts } = all;
  const as = async (name: string, password?: string) => {
    const page = all.open();
    await page.signIn(name, password);
    return page;
  };
  return {
    ...all,
    players,
    called,
    late,
    as,
    saved: (name: string) => parts.db.prepare("SELECT minecraftName, minecraftUuid FROM accounts WHERE name = ?").raw().get(name),
    log: () => parts.db.prepare("SELECT kind, name, details FROM activity WHERE kind LIKE 'minecraft%' ORDER BY id").raw().all() as unknown[],
    sql: (text: string, ...values: unknown[]) => void parts.db.prepare(text).run(...values),
  };
}
const set = (page: Page, name: unknown) => page.call("PUT", URL, { name });
const NOTHING = [null, null];

test("an admin saves Mojang's spelling and the UUID in one, and removes both", async () => {
  const { as, called, saved, log } = await filled();
  const page = await as("adam");
  expect(await set(page, "MOSSFOX")).toEqual([200, true]);
  expect([saved("adam"), called]).toEqual([["Mossfox", uuid("1")], ["MOSSFOX"]]);
  expect(await set(page, null)).toEqual([200, true]);
  expect([saved("adam"), called.length]).toEqual([NOTHING, 1]);
  expect(log()).toEqual([["minecraftNameSet", "adam", '{"player":"Mossfox"}'], ["minecraftNameRemoved", "adam", "{}"]]);
  expect(await set(await as("olivia"), "Mossfox")).toEqual([200, true]);
});

test("the person and the admins read the name, never the UUID, and nobody else does", async () => {
  const { as, open, sql, ids } = await filled();
  const page = await as("adam");
  expect((await page.send("GET", "/api/session")).json().account).not.toHaveProperty("minecraftName");
  await set(page, "Mossfox");
  await page.signIn("adam");
  expect((await page.send("GET", "/api/session")).json().account).toMatchObject({ name: "adam", minecraftName: "Mossfox" });
  const list = await (await as("olivia")).send("GET", "/api/accounts");
  expect(list.json().map(({ name, minecraftName }: { name: string; minecraftName?: string }) => [name, minecraftName])).toEqual([["olivia", undefined], ["adam", "Mossfox"], ["mira", undefined], ["jonas", undefined]]);
  const everything = [list, await page.send("GET", "/api/session"), await page.send("GET", "/api/activity"), await page.send("GET", "/api/sessions")].map(({ body }) => body).join();
  expect(everything).not.toMatch(/uuid|00000000-0000-4000/i);
  for (const other of [open(), await as("mira"), await as("jonas")]) {
    for (const url of ["/api/session", "/api/sessions", "/api/accounts", "/api/activity"]) expect((await other.send("GET", url)).body).not.toContain("Mossfox");
  }
  // Only an admin has one, whatever the row says.
  sql("UPDATE accounts SET admin = 0 WHERE id = ?", ids.adam);
  expect((await page.send("GET", "/api/session")).json().account).not.toHaveProperty("minecraftName");
});

test("the same name again calls nobody and is no entry in the log", async () => {
  const { as, called, log } = await filled();
  const page = await as("adam");
  expect(await set(page, null)).toEqual([200, true]);
  await set(page, "Mossfox");
  expect(await set(page, "Mossfox")).toEqual([200, true]);
  expect([called.length, log().length]).toEqual([1, 1]);
  // In another case it could be a new spelling, so it is looked up.
  expect(await set(page, "mossfox")).toEqual([200, true]);
  expect([called.length, log().length]).toEqual([2, 1]);
});

test("a player belongs to one account, by name in any case and by UUID", async () => {
  const { as, called, players, saved, log } = await filled();
  const [adam, olivia] = [await as("adam"), await as("olivia")];
  await set(adam, "Mossfox");
  for (const name of ["Mossfox", "MOSSFOX"]) expect(await set(olivia, name)).toEqual([200, false]);
  expect(called).toHaveLength(1);
  // The same player under a new name.
  players.set("farnkraut", { name: "Farnkraut", id: uuid("1").replaceAll("-", "") });
  expect(await set(olivia, "Farnkraut")).toEqual([200, false]);
  expect([saved("olivia"), log().length]).toEqual([NOTHING, 1]);
  expect(await set(adam, "Farnkraut")).toEqual([200, true]);
  expect(saved("adam")).toEqual(["Farnkraut", uuid("1")]);
  // Free again.
  await set(adam, null);
  expect(await set(olivia, "Farnkraut")).toEqual([200, true]);
});

test("nothing is saved when the player is not there, Mojang is away or the name is wrong", async () => {
  const { as, late, called, saved, log } = await filled();
  const page = await as("adam");
  await set(page, "Birkenrinde");
  expect(await set(page, "Farnkraut")).toEqual([404, { error: "noSuchPlayer" }]);
  late.act = () => Promise.reject(new OutsideError("tooLate"));
  expect(await set(page, "Mossfox")).toEqual([503, { error: "mojangDown" }]);
  const before = called.length;
  for (const wrong of ["@a", "a b", "ab", "", "a".repeat(17), "Mossfox\n", 5, true, ["Mossfox"], {}, undefined]) expect([wrong, ...(await set(page, wrong))]).toEqual([wrong, 400, { error: "invalid" }]);
  for (const body of [{ name: "Mossfox", id: "x" }, { name: "Mossfox", uuid: uuid("1") }, { name: "Mossfox", account: "x" }, [], "null"]) expect([body, ...(await page.call("PUT", URL, body))]).toEqual([body, 400, { error: "invalid" }]);
  expect([saved("adam"), log().length, called.length]).toEqual([["Birkenrinde", uuid("2")], 1, before]);
  // The next try is let in.
  late.act = async () => {};
  expect(await set(page, "Mossfox")).toEqual([200, true]);
});

test("the 31st lookup in a minute waits, over all accounts", async () => {
  const { as, called } = await filled();
  const [adam, olivia] = [await as("adam"), await as("olivia")];
  for (let i = 0; i < 15; i++) for (const page of [adam, olivia]) expect((await set(page, `nobody_${i}`))[0]).toBe(404);
  expect(await set(olivia, "Mossfox")).toEqual([429, { error: "wait", waitFor: expect.any(Number) }]);
  expect(called).toHaveLength(30);
  // Without a lookup it goes on.
  expect(await set(olivia, null)).toEqual([200, true]);
});

test("whoever loses session, role or account while Mojang answers saves nothing", async () => {
  const { as, late, saved, log, sql, ids } = await filled();
  const during = async (work: () => void) => {
    const page = await as("adam");
    late.act = async () => work();
    return set(page, "Mossfox");
  };
  expect(await during(() => sql("DELETE FROM sessions"))).toEqual([401, { error: "signedOut" }]);
  expect(await during(() => sql("UPDATE accounts SET admin = 0 WHERE id = ?", ids.adam))).toEqual([403, { error: "forbidden" }]);
  sql("UPDATE accounts SET admin = 1 WHERE id = ?", ids.adam);
  expect(await during(() => sql("UPDATE accounts SET ownPassword = 0 WHERE id = ?", ids.adam))).toEqual([403, { error: "mustChangePassword" }]);
  sql("UPDATE accounts SET ownPassword = 1 WHERE id = ?", ids.adam);
  // Someone else took it meanwhile.
  expect(await during(() => sql("UPDATE accounts SET minecraftName = 'MOSSFOX', minecraftUuid = ? WHERE id = ?", uuid("9"), ids.olivia))).toEqual([200, false]);
  sql("UPDATE accounts SET minecraftName = 'Farnkraut', minecraftUuid = ? WHERE id = ?", uuid("1"), ids.olivia);
  expect(await during(() => {})).toEqual([200, false]);
  expect([saved("adam"), log()]).toEqual([NOTHING, []]);
  expect(await during(() => sql("DELETE FROM accounts WHERE id = ?", ids.adam))).toEqual([401, { error: "signedOut" }]);
});

test("whoever loses the role while the body is on its way learns nothing, and Mojang is not asked", async () => {
  const { app, as, called, sql, ids } = await filled();
  let act = () => {};
  app.addHook("preHandler", async () => act());
  const [adam, olivia] = [await as("adam"), await as("olivia")];
  await set(olivia, "Mossfox");
  act = () => sql("UPDATE accounts SET admin = 0 WHERE id = ?", ids.adam);
  for (const name of ["Mossfox", "Birkenrinde"]) {
    sql("UPDATE accounts SET admin = 1 WHERE id = ?", ids.adam);
    expect([name, ...(await set(adam, name))]).toEqual([name, 403, { error: "forbidden" }]);
  }
  expect(called).toEqual(["Mossfox"]);
});

test("two admins want the same player at once: one gets it", async () => {
  const { as, late, log } = await filled();
  const [adam, olivia] = [await as("adam"), await as("olivia")];
  let both = () => {};
  const here = new Promise<void>((done) => (both = done));
  let waiting = 0;
  late.act = () => (++waiting === 2 && both(), here);
  const answers = await Promise.all([set(adam, "Mossfox"), set(olivia, "mossfox")]);
  expect(answers.map(([, answer]) => answer).sort()).toEqual([false, true]);
  expect(log()).toHaveLength(1);
});

test("while one lookup of an account runs, another call for it waits, so an old answer never wins", async () => {
  const { as, late, saved } = await filled();
  const [page, phone, olivia] = [await as("adam"), await as("adam"), await as("olivia")];
  let answer = () => {};
  let asked = () => {};
  const there = new Promise<void>((done) => (asked = done));
  late.act = () => new Promise((done) => (answer = done, asked()));
  const first = set(page, "Mossfox");
  await there;
  for (const name of ["Birkenrinde", null]) expect(await set(phone, name)).toEqual([429, { error: "wait", waitFor: 1000 }]);
  expect(await set(olivia, null)).toEqual([200, true]);
  answer();
  expect(await first).toEqual([200, true]);
  expect(await set(phone, null)).toEqual([200, true]);
  expect(saved("adam")).toEqual(NOTHING);
});

test("the name goes with the admin role and with the account, and is free then", async () => {
  const { as, saved, ids, sql } = await filled();
  const [adam, olivia] = [await as("adam"), await as("olivia")];
  await set(adam, "Mossfox");
  // A new password alone keeps it.
  expect(await olivia.call("PATCH", `/api/accounts/${ids.adam}`, { password: "another-long-one" })).toEqual([204, ""]);
  expect(saved("adam")).toEqual(["Mossfox", uuid("1")]);
  expect(await olivia.call("PATCH", `/api/accounts/${ids.adam}`, { admin: false })).toEqual([204, ""]);
  expect(saved("adam")).toEqual(NOTHING);
  expect(await set(olivia, "Mossfox")).toEqual([200, true]);
  // Back as an admin it is not there again.
  await olivia.call("PATCH", `/api/accounts/${ids.adam}`, { admin: true });
  expect(saved("adam")).toEqual(NOTHING);
  sql("UPDATE accounts SET ownPassword = 1");
  expect(await set(await as("adam", "another-long-one"), "Birkenrinde")).toEqual([200, true]);
  expect(await set(olivia, "Birkenrinde")).toEqual([200, false]);
  expect(await olivia.call("DELETE", `/api/accounts/${ids.adam}`)).toEqual([204, ""]);
  expect(await set(olivia, "Birkenrinde")).toEqual([200, true]);
});

test("the old owner keeps the name after handing over, as an admin", async () => {
  const { as, saved, ids, sql } = await filled();
  const olivia = await as("olivia");
  await set(olivia, "Mossfox");
  sql("UPDATE accounts SET admin = 0 WHERE id = ?", ids.olivia);
  expect((await olivia.send("GET", "/api/session")).json().account.minecraftName).toBe("Mossfox");
  await olivia.call("POST", "/api/owner", { id: ids.adam, password: "correct-horse-battery" });
  expect(saved("olivia")).toEqual(["Mossfox", uuid("1")]);
  expect((await olivia.send("GET", "/api/session")).json().account).toMatchObject({ admin: true, minecraftName: "Mossfox" });
});

test("the entry in the log and the name are written together or not at all", async () => {
  const { as, parts, saved } = await filled();
  const page = await as("adam");
  parts.db.exec("CREATE TRIGGER full BEFORE INSERT ON activity WHEN NEW.kind LIKE 'minecraft%' BEGIN SELECT RAISE(ABORT, 'full'); END");
  expect((await set(page, "Mossfox"))[0]).toBe(500);
  expect(saved("adam")).toEqual(NOTHING);
});

test("another owner has a name as an admin has, and keeps it when that role comes and goes", async () => {
  const { as, saved, fill } = await filled();
  const id = await fill.account("cora", { coOwner: true });
  const [cora, olivia] = [await as("cora"), await as("olivia")];
  expect(await set(cora, "Mossfox")).toEqual([200, true]);
  const listed = async () => ((await olivia.send("GET", "/api/accounts")).json() as { name: string }[]).find(({ name }) => name === "cora");
  expect(await listed()).toMatchObject({ coOwner: true, minecraftName: "Mossfox" });
  for (const url of ["/api/owners/take", "/api/owners"]) expect(await olivia.call("POST", url, { id, password: PASSWORD })).toEqual([200, expect.any(Number)]);
  expect([saved("cora"), await listed()]).toEqual([["Mossfox", uuid("1")], expect.objectContaining({ coOwner: true, minecraftName: "Mossfox" })]);
});
