import { Readable } from "node:stream";
import { expect, test } from "vitest";
import { browser, filledApp } from "./testAccounts.ts";
import { testParts } from "./testParts.ts";
import { buildApp } from "./app.ts";

const URL = "/api/calls";

async function filled() {
  const all = await filledApp();
  const as = async (name: string) => {
    const page = all.open();
    await page.signIn(name);
    return page;
  };
  return { ...all, as, entries: () => all.parts.db.prepare("SELECT name, details FROM activity WHERE kind = 'callSwitched' ORDER BY id").raw().all() };
}

test("both are on at first, each is switched on its own, and it lasts over a restart", async () => {
  const { as, parts, entries } = await filled();
  const page = await as("adam");
  expect(await page.call("GET", URL)).toEqual([200, { skins: true, versions: true }]);
  expect(await page.call("PATCH", URL, { skins: false })).toEqual([200, { skins: false, versions: true }]);
  expect(await page.call("PATCH", URL, { versions: false })).toEqual([200, { skins: false, versions: false }]);
  const again = browser(buildApp(testParts({ db: parts.db })), page.cookies);
  expect(await again.call("GET", URL)).toEqual([200, { skins: false, versions: false }]);
  expect(await page.call("PATCH", URL, { skins: true })).toEqual([200, { skins: true, versions: false }]);
  expect(entries()).toEqual([["adam", '{"call":"skins","on":false}'], ["adam", '{"call":"versions","on":false}'], ["adam", '{"call":"skins","on":true}']]);
});

test("every open page of an overall admin hears a change, nobody else does, and no change is no news", async () => {
  const { as, entries } = await filled();
  const [adam, olivia, mira] = [await as("adam"), await as("olivia"), await as("mira")];
  const pages = await Promise.all([adam, olivia, mira].map((page) => page.listen()));
  const heard = () => pages.map((page) => page.heard().filter(({ type }) => type === "calls").length);
  await adam.call("PATCH", URL, { skins: true, versions: true });
  await adam.call("PATCH", URL, {});
  expect([heard(), entries()]).toEqual([[0, 0, 0], []]);
  await adam.call("PATCH", URL, { skins: false });
  await new Promise((done) => setImmediate(done));
  expect(heard()).toEqual([1, 1, 0]);
  for (const page of pages) page.stream.destroy();
});

test("every open page hears whether there are real faces, when it opens and when that changes", async () => {
  const { as } = await filled();
  const adam = await as("adam");
  await adam.call("PATCH", URL, { skins: false });
  const pages = await Promise.all(["olivia", "mira", "jonas"].map(async (name) => (await as(name)).listen()));
  await adam.call("PATCH", URL, { versions: false });
  await adam.call("PATCH", URL, { skins: true });
  await new Promise((done) => setImmediate(done));
  for (const page of pages) {
    expect(page.heard().flatMap((event) => (event.type === "skins" ? [event.on] : []))).toEqual([false, true]);
    page.stream.destroy();
  }
});

test.each([
  ["lost the right", "UPDATE accounts SET admin = 0 WHERE name = 'adam'", 403],
  ["was removed", "DELETE FROM accounts WHERE name = 'adam'", 401],
])("whoever %s while the rest of the change is on its way changes nothing", async (_, sql, status) => {
  const { as, parts, entries } = await filled();
  const page = await as("adam");
  const body = new Readable({ read() {} });
  const answer = page.send("PATCH", URL, body);
  body.push('{"skins":');
  await new Promise((done) => setTimeout(done, 20));
  parts.db.exec(sql);
  body.push("false}");
  body.push(null);
  expect([(await answer).statusCode, entries(), await (await as("olivia")).call("GET", URL)]).toEqual([status, [], [200, { skins: true, versions: true }]]);
});

test("anything but these two and true or false is refused, and changes nothing", async () => {
  const { as } = await filled();
  const page = await as("olivia");
  for (const body of [{ skins: "false" }, { skins: 0 }, { skins: null }, { skins: false, discord: false }, { __proto__x: true }, [], "true"]) expect([body, ...(await page.call("PATCH", URL, body))]).toEqual([body, 400, { error: "invalid" }]);
  expect(await page.call("GET", URL)).toEqual([200, { skins: true, versions: true }]);
});

test("the switch and its entry are written together or not at all", async () => {
  const { as, parts } = await filled();
  const page = await as("adam");
  parts.db.exec("CREATE TRIGGER full BEFORE INSERT ON activity WHEN NEW.kind = 'callSwitched' BEGIN SELECT RAISE(ABORT, 'full'); END");
  expect((await page.call("PATCH", URL, { skins: false }))[0]).toBe(500);
  expect(await page.call("GET", URL)).toEqual([200, { skins: true, versions: true }]);
});
