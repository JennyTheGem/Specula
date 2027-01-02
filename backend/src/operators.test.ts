import { rmSync, writeFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import { filled as withGame, FOX, fox, LENA, lena, NEW, QUICK, TOM, tom, uuid } from "./testGame.ts";

const DONE = [204, ""];
const op = (player: { uuid: string; name: string }, level = 3) => ({ ...player, level, bypassesPlayerLimit: false });

/** nora manages Survival and helps on Creative, carl the other way round. */
async function filled({ lists = QUICK.lists } = {}) {
  const all = await withGame({ lists });
  const { db, fill, opsPath } = all;
  await fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  await fill.account("carl", { roles: { survival: "helper", creative: "admin" } });
  const as = async (name: string) => {
    const page = all.open();
    await page.signIn(name);
    const stream = await page.listen();
    const seen = (server = "survival") => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === server ? [event.server.operators] : []));
    return { ...page, seen, type: (command: string) => page.call("POST", "/api/servers/survival/command", { command }) };
  };
  return {
    ...all, as,
    put: (entries: unknown, server?: string) => writeFileSync(opsPath(server), typeof entries === "string" ? entries : JSON.stringify(entries)),
    rows: () => db.prepare("SELECT name FROM operators WHERE server = 'survival' ORDER BY name").pluck().all(),
  };
}

test("who manages the server sees its operators, by name or else by id, and nobody else does", async () => {
  const { as, put, parts } = await filled();
  const pages = { olivia: await as("olivia"), adam: await as("adam"), nora: await as("nora"), carl: await as("carl"), mira: await as("mira"), jonas: await as("jonas") };
  put([op(tom), op(fox), op({ uuid: LENA, name: "@a" }), op({ uuid: NEW, name: "mossfox" })]);
  put([op(lena)], "creative");
  for (const id of ["survival", "creative"]) await parts.operators.look(id);
  const now = Object.fromEntries(Object.entries(pages).map(([name, page]) => [name, [page.seen().at(-1), page.seen("creative").at(-1)]]));
  const all = [LENA, "Mossfox", NEW, "TinkerTom"];
  expect(now).toEqual({ olivia: [all, ["lena_baut"]], adam: [all, ["lena_baut"]], nora: [all, []], carl: [[], ["lena_baut"]], mira: [[], undefined], jonas: [[], undefined] });
  // Also right after a reload, and nothing new is told twice.
  expect([(await as("nora")).seen(), (await as("mira")).seen()]).toEqual([[all], [[]]]);
  const before = pages.nora.seen().length;
  await parts.operators.look("survival");
  expect(pages.nora.seen().length).toBe(before);
});

test("a command on the console shows at once, and so does what changed when the server starts and stops", async () => {
  const { as, put, start, stop } = await filled();
  const nora = await as("nora");
  put([op(tom)]);
  await start();
  await expect.poll(() => nora.seen().at(-1)).toEqual(["TinkerTom"]);
  expect(await nora.type("op Mossfox")).toEqual(DONE);
  await expect.poll(() => nora.seen().at(-1)).toEqual(["Mossfox", "TinkerTom"]);
  expect(await nora.type("deop TinkerTom")).toEqual(DONE);
  await expect.poll(() => nora.seen().at(-1)).toEqual(["Mossfox"]);
  put([op(lena)]);
  await stop();
  await expect.poll(() => nora.seen().at(-1)).toEqual(["lena_baut"]);
});

test("a list that is missing, broken or too long changes nothing and is said once, an empty one counts", async () => {
  const { as, put, parts, opsPath, said, rows } = await filled();
  const look = () => parts.operators.look("survival");
  const nora = await as("nora");
  await look();
  expect(said).toEqual([]);
  put([op(fox)]);
  await look();
  const before = nora.seen().length;
  for (const bad of ["", "{}", "[", "null", '[{"uuid":5,"name":"x"}]', Array.from({ length: 10_001 }, (_, i) => op({ uuid: `${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`, name: `p${i}` }))]) {
    put(bad);
    await look();
  }
  rmSync(opsPath());
  await look();
  await look();
  expect([rows(), nora.seen().length]).toEqual([["Mossfox"], before]);
  expect(said).toEqual([expect.stringContaining("Operators of survival: the list is broken"), expect.stringContaining("the list is missing")]);
  put([]);
  await look();
  expect([rows(), nora.seen().at(-1)]).toEqual([[], []]);
});

test("it looks by itself, but at a broken list only once a minute unless it changed", async () => {
  const { put, parts, rows } = await filled();
  put([op(fox)]);
  void parts.operators.begin();
  await expect.poll(rows).toEqual(["Mossfox"]);
  const read = vi.spyOn(JSON, "parse");
  put("[broken");
  await expect.poll(() => read.mock.calls.filter(([text]) => text === "[broken").length).toBe(1);
  await new Promise((done) => setTimeout(done, 200));
  expect(read.mock.calls.filter(([text]) => text === "[broken").length).toBe(1);
  read.mockRestore();
  put([op(tom)]);
  await expect.poll(rows).toEqual(["TinkerTom"]);
});

test("an operator has a face for as long as they are one, and a removed server gets nothing back", async () => {
  const { put, parts, db, rows, said } = await filled();
  const skins = () => db.prepare("SELECT uuid FROM skins ORDER BY uuid").pluck().all();
  put([op(fox), op(tom)]);
  await parts.operators.look("survival");
  expect(skins()).toEqual([FOX, TOM]);
  put([op(tom), op({ uuid: uuid(5), name: "Birke" })]);
  await parts.operators.look("survival");
  expect(skins()).toEqual([TOM, uuid(5)]);
  // While its file is read.
  const look = parts.operators.look("survival");
  for (let i = 0; i < 5; i++) await null;
  db.exec("DELETE FROM operators; UPDATE servers SET removedAt = 1 WHERE id = 'survival'");
  await look;
  expect([rows(), said]).toEqual([[], []]);
});
