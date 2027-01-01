import { expect, onTestFinished, test, vi } from "vitest";
import type { Wanted } from "../../../shared/bot.ts";
import { DEFAULT_SERVER_DISCORD, type ServerDiscord } from "../../../shared/serverDiscord.ts";
import { LOOK } from "../live.ts";
import { filledApp } from "../testAccounts.ts";
import { BOT_SECRET } from "../testParts.ts";
import type { Bot } from "./bot.ts";

const [ONE, TWO] = ["100000000000000001", "100000000000000002"];

/** The bot of an install with an old server that is removed. tie saves settings past the routes, seen is what it was told last. */
async function filled(publicUrl: string | null = "https://specula.example.org") {
  const all = await filledApp({ config: { botSecret: BOT_SECRET } });
  const { db, bot, sessions, config } = all.parts;
  const tie = (server: string, value: Partial<ServerDiscord> = {}) =>
    sessions.change(() => {
      db.prepare("INSERT OR REPLACE INTO settings VALUES (?, 'discord', ?)").run(server, JSON.stringify({ ...DEFAULT_SERVER_DISCORD, guild: ONE, ...value }));
      bot.changed();
    });
  // Only now: the made up browser calls without a proxy.
  config.publicUrl = publicUrl;
  sessions.change(() => bot.setToken("a.bot.token"));
  const out = bot.open({ destroy() {}, writableEnded: false, req: { socket: { destroyed: false } } } as unknown as Parameters<Bot["open"]>[0]);
  if (typeof out === "string") throw new Error("No stream");
  onTestFinished(() => bot.close());
  let last = "";
  out.on("data", (text) => (last = String(text).trim() || last));
  await new Promise((resolve) => setImmediate(resolve));
  return { ...all, db, config, tie, seen: () => (JSON.parse(last) as Wanted).whitelist };
}

test("the bot is told for each Discord server which Minecraft servers take requests there, also before it was online", async () => {
  const { tie, seen } = await filled();
  expect(seen()).toEqual([]);
  tie("old");
  tie("survival");
  expect(seen()).toEqual([{ guild: ONE, servers: [{ id: "survival", name: "survival" }] }]);
  tie("creative");
  expect(seen()).toEqual([{ guild: ONE, servers: ["survival", "creative"].map((id) => ({ id, name: id })) }]);
  tie("creative", { guild: TWO });
  expect(seen().map(({ guild, servers }) => [guild, servers.length])).toEqual([[ONE, 1], [TWO, 1]]);
  tie("survival", { whitelist: false });
  expect(seen().map(({ guild }) => guild)).toEqual([TWO]);
  tie("creative", { guild: null });
  expect(seen()).toEqual([]);
});

test("without a public address it works nowhere", async () => {
  const { tie, seen, config } = await filled(null);
  tie("survival");
  expect(seen()).toEqual([]);
  // It was only the address.
  config.publicUrl = "https://specula.example.org";
  tie("creative");
  expect(seen()).toHaveLength(1);
});

test("the switch on the page and a removed server reach the bot at once, a rename past the routes at the next look", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  onTestFinished(() => void vi.useRealTimers());
  const { db, tie, seen, open } = await filled();
  tie("survival");
  tie("creative");
  const page = open();
  await page.signIn("adam");
  const names = () => seen().flatMap(({ servers }) => servers.map(({ name }) => name));
  const set = async (whitelist: boolean) => (await page.send("PATCH", "/api/servers/survival/settings", { discord: { whitelist } })).statusCode;
  expect([await set(false), names()]).toEqual([200, ["creative"]]);
  expect([await set(true), names()]).toEqual([200, ["survival", "creative"]]);
  expect(await page.call("DELETE", "/api/servers/survival")).toEqual([204, ""]);
  await vi.waitFor(() => expect(names()).toEqual(["creative"]));
  db.exec("UPDATE servers SET name = 'Mossy' WHERE id = 'creative'");
  expect(names()).toEqual(["creative"]);
  vi.advanceTimersByTime(LOOK);
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(names()).toEqual(["Mossy"]);
});
