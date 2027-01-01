import { expect, onTestFinished, test, vi } from "vitest";
import { MAX_COMMANDS } from "../../shared/savedCommands.ts";
import type { SavedCommand } from "../../shared/server.ts";
import { filledApp } from "./testAccounts.ts";

const SAVE = (values: object, server = "survival") => ["POST", `/api/servers/${server}/commands`, values] as const;
const REMOVE = (id: string, server = "survival") => ["DELETE", `/api/servers/${server}/commands/${id}`] as const;
const DONE = [204, ""];
const refused = (status: number, error: string) => [status, { error }];

async function filled() {
  const all = await filledApp();
  const { db, live } = all.parts;
  onTestFinished(() => live.close());
  await all.fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  return {
    ...all,
    as: async (name: string) => {
      const page = all.open();
      await page.signIn(name);
      const stream = await page.listen();
      /** As the open page has it now. */
      const seen = (server = "survival") => stream.heard().flatMap((event) => (event.type === "server" && event.server.id === server ? [event.server.commands] : [])).at(-1)!;
      return { ...page, seen };
    },
    rows: () => db.prepare("SELECT server, name, command FROM commands ORDER BY rowid").raw().all(),
    log: () => db.prepare("SELECT kind, name, details FROM activity WHERE kind <> 'signIn' ORDER BY id").raw().all().map((one) => (one as string[]).join(" ")),
  };
}
const plain = (commands: SavedCommand[]) => commands.map(({ name, command }) => `${name}: ${command}`);

test("a saved command shows at once for everyone with the console and nobody else, stays, and the log gets only its name", async () => {
  const { as, log } = await filled();
  const [adam, nora, mira, jonas] = [await as("adam"), await as("nora"), await as("mira"), await as("jonas")];
  expect(await adam.call(...SAVE({ name: " Day ", command: "/time set S3CRET" }))).toEqual(DONE);
  expect(await nora.call(...SAVE({ name: "Wand", command: "//wand" }))).toEqual(DONE);
  for (const page of [adam, nora, await as("adam")]) expect(plain(page.seen())).toEqual(["Day: time set S3CRET", "Wand: /wand"]);
  expect([mira.seen(), jonas.seen(), adam.seen("creative")]).toEqual([[], [], []]);
  const [{ id }] = adam.seen();
  // It keeps its place and its id.
  expect(await nora.call(...SAVE({ id, name: "day", command: "time set noon" }))).toEqual(DONE);
  expect([plain(adam.seen()), adam.seen()[0].id]).toEqual([["day: time set noon", "Wand: /wand"], id]);
  expect(await nora.call(...REMOVE(id))).toEqual(DONE);
  expect(plain(adam.seen())).toEqual(["Wand: /wand"]);
  expect(log()).toEqual(['commandSaved adam {"name":"Day"}', 'commandSaved nora {"name":"Wand"}', 'commandChanged nora {"name":"day"}', 'commandRemoved nora {"name":"day"}']);
});

test("nothing that changes nothing is logged", async () => {
  const { as, log } = await filled();
  const page = await as("adam");
  await page.call(...SAVE({ name: "Day", command: "list" }));
  const [{ id }] = page.seen();
  expect([await page.call(...SAVE({ id, name: "Day", command: "/list" })), await page.call(...REMOVE("gone"))]).toEqual([DONE, DONE]);
  expect(log().length).toBe(1);
});

test("every save goes through the same check as the form", async () => {
  const { as, rows, log } = await filled();
  const page = await as("adam");
  await page.call(...SAVE({ name: "Day", command: "list" }));
  for (const values of [{}, { name: "A" }, { name: "A", command: 1 }, { name: "A", command: "list", server: "creative" }, { name: " ", command: "list" }, { name: "x".repeat(25), command: "list" }, { name: "\u200b", command: "list" }, { name: "\u3164", command: "list" }, { name: "\u2800", command: "list" }, { name: "Day\u202egnp", command: "list" }, { name: "\u2066Day", command: "list" }, { name: "A", command: " / " }, { name: "A", command: "say a\nstop" }, { name: "A", command: "x".repeat(1001) }]) expect(await page.call(...SAVE(values)), JSON.stringify(values).slice(0, 60)).toEqual(refused(400, "invalid"));
  expect(await page.call(...SAVE({ name: "DAY", command: "list" }))).toEqual(refused(409, "taken"));
  expect(await page.call(...SAVE({ id: "gone", name: "A", command: "list" }))).toEqual(refused(404, "unknown"));
  expect([rows().length, log().length]).toEqual([1, 1]);
  for (let i = 1; i < MAX_COMMANDS; i++) expect(await page.call(...SAVE({ name: ["\u{1f469}\u200d\u{1f680}", "\u0646\u0647\u0627\u0631"][i - 1] ?? `n${i}`, command: "list" }))).toEqual(DONE);
  expect(await page.call(...SAVE({ name: "more", command: "list" }))).toEqual(refused(409, "full"));
  // Each server has its own.
  expect(await page.call(...SAVE({ name: "Day", command: "list" }, "creative"))).toEqual(DONE);
});

test("only who has the console of this server saves and removes, also when it was taken away meanwhile, and never through another server", async () => {
  const { as, rows, parts } = await filled();
  const [adam, nora, mira] = [await as("adam"), await as("nora"), await as("mira")];
  await adam.call(...SAVE({ name: "Day", command: "list" }, "creative"));
  const [{ id }] = adam.seen("creative");
  const values = { id, name: "Mine", command: "op nora" };
  expect([await nora.call(...SAVE(values, "creative")), await nora.call(...REMOVE(id, "creative")), await mira.call(...SAVE({ name: "A", command: "list" })), await mira.call(...REMOVE(id))]).toEqual(Array(4).fill(refused(403, "forbidden")));
  expect([await nora.call(...SAVE(values)), await nora.call(...REMOVE(id))]).toEqual([refused(404, "unknown"), DONE]);
  const { change } = parts.sessions;
  for (const send of [() => nora.call(...SAVE({ name: "A", command: "list" })), () => nora.call(...REMOVE(id))]) {
    parts.db.exec("UPDATE roles SET role = 'admin' WHERE server = 'survival'");
    vi.spyOn(parts.sessions, "change").mockImplementationOnce((work) => {
      parts.db.exec("UPDATE roles SET role = 'moderator' WHERE role = 'admin'");
      return change(work);
    });
    expect(await send()).toEqual(refused(403, "forbidden"));
  }
  expect(rows()).toEqual([["creative", "Day", "list"]]);
});
