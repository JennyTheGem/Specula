import { expect, test } from "vitest";
import { DEFAULT_GAME, DEFAULT_RULES } from "../../shared/game.ts";
import { DEFAULT_JOIN_PAGE, type JoinPage } from "../../shared/joinPage.ts";
import { DEFAULT_SERVER_DISCORD } from "../../shared/serverDiscord.ts";
import { testIcon } from "../../shared/testIcon.ts";
import { readConfig } from "./config.ts";
import { prepareStart, serverProperties } from "./serverProperties.ts";
import { allServers } from "./servers.ts";
import { readSettings, savedStart, saveSettings, SECTIONS } from "./settings.ts";
import { filler } from "./testAccounts.ts";
import { SECRET_KEY, testParts } from "./testParts.ts";
import { setWorldRules } from "./worldRules.ts";

const GUILD = "100000000000000001";
const FIRST = { join: DEFAULT_JOIN_PAGE, discord: DEFAULT_SERVER_DISCORD, game: DEFAULT_GAME, rules: DEFAULT_RULES, maintenance: { operators: true, admins: true } };

/** One server, and a way to put any text into its rows. */
function one() {
  const { db, ...parts } = testParts();
  filler({ db, ...parts }).server("survival");
  const put = (section: string, value: unknown) => db.prepare("INSERT OR REPLACE INTO settings VALUES ('survival', ?, ?)").run(section, typeof value === "string" ? value : JSON.stringify(value));
  return { db, parts: { db, ...parts }, put, rows: () => db.prepare("SELECT section FROM settings").pluck().all(), read: () => readSettings(db, "survival") };
}

test("nothing saved is every default, and each of them could be saved", () => {
  const { read } = one();
  expect(read()).toEqual(FIRST);
  for (const { first, check } of Object.values(SECTIONS)) expect((check as (...values: unknown[]) => unknown)(first, first, null)).toEqual(first);
});

test("what was saved before a part existed gets its default, the rest stays", () => {
  const { put, read } = one();
  put("discord", { guild: GUILD, whitelist: false, events: { started: false } });
  put("join", { look: { form: "center" }, texts: { en: { heading: "Hello" } } });
  expect(read()).toEqual({
    ...FIRST,
    discord: { ...DEFAULT_SERVER_DISCORD, guild: GUILD, whitelist: false, events: { ...DEFAULT_SERVER_DISCORD.events, started: false } },
    join: { ...DEFAULT_JOIN_PAGE, look: { background: null, form: "center" }, texts: { ...DEFAULT_JOIN_PAGE.texts, en: { ...DEFAULT_JOIN_PAGE.texts.en, heading: "Hello" } } },
  });
});

test.each(["", "{", "null", "5", '"text"', "[]", "[[]]", "{}", '{"events":null,"texts":null,"look":7}', '{"__proto__":{"links":false},"constructor":1}', '{"texts":{"en":[],"de":{"heading":5}}}'])("a broken row %s is the default and never a crash", (text) => {
  const { put, read } = one();
  for (const section of Object.keys(FIRST)) put(section, text);
  put("later", text);
  expect(read()).toEqual(FIRST);
});

test("a wrong part of a row loses only itself", () => {
  const { put, read } = one();
  put("discord", { ...DEFAULT_SERVER_DISCORD, guild: GUILD, role: 7, channel: "<#1>", ban: "yes", status: false, events: { ...DEFAULT_SERVER_DISCORD.events, crashed: 1, backup: false } });
  put("join", { links: false, note: "maybe", look: { background: { url: "https://example.org/x.png" }, form: "left" }, texts: { en: { heading: "x".repeat(61), intro: "Hello" }, de: 1 } });
  // The switches that came later are missing, as in an old row.
  const { showPlayers: _names, logAddresses: _addresses, commandBlocks: _blocks, icon: _icon, ...old } = DEFAULT_GAME;
  put("game", { ...old, maxPlayers: 5000, messageTop: "a\nonline-mode=false", messageBottom: "Hello", difficulty: "constructor", viewDistance: 7, pvp: 0, nether: false, icon: "data:image/png;base64,AAAA", seed: 12, hardcore: true, onlineMode: false });
  put("rules", { keepInventory: true, weather: "off", sleepPercent: 101, pvp: false });
  put("maintenance", { operators: false, admins: "no" });
  expect(read()).toEqual({
    game: { ...DEFAULT_GAME, messageBottom: "Hello", viewDistance: 7, nether: false, hardcore: true },
    rules: { ...DEFAULT_RULES, keepInventory: true },
    maintenance: { operators: false, admins: true },
    discord: { ...DEFAULT_SERVER_DISCORD, guild: GUILD, status: false, events: { ...DEFAULT_SERVER_DISCORD.events, backup: false } },
    join: { ...DEFAULT_JOIN_PAGE, links: false, texts: { ...DEFAULT_JOIN_PAGE.texts, en: { ...DEFAULT_JOIN_PAGE.texts.en, intro: "Hello" } } },
  });
});

test("seed and hardcore stay what the world was made with, whoever calls", () => {
  const { db, put, read } = one();
  for (const fixed of [{ seed: "7" }, { hardcore: true }]) expect(() => saveSettings(db, "survival", { game: { pvp: false, ...fixed } }, null)).toThrow("invalid");
  expect(read().game).toEqual(DEFAULT_GAME);
  put("game", { seed: "-4172144997902289642", hardcore: true });
  saveSettings(db, "survival", { game: { pvp: false } }, null);
  expect(read().game).toEqual({ ...DEFAULT_GAME, seed: "-4172144997902289642", hardcore: true, pvp: false });
});

test("a start gets what is saved at that moment, and so do the world rules", async () => {
  const { db, parts, put } = one();
  expect(savedStart(db, "survival")).toEqual({ game: DEFAULT_GAME, rules: DEFAULT_RULES, version: "1.21.11", ownJar: false, maintenance: false });
  put("game", { seed: "77", hardcore: true });
  saveSettings(db, "survival", { game: { maxPlayers: 7, pvp: false, icon: testIcon() }, rules: { keepInventory: true } }, null);
  const text = serverProperties(savedStart(db, "survival"), "x");
  for (const line of ["max-players=7", "level-seed=77", "hardcore=true", "white-list=true"]) expect(text.split("\n")).toContain(line);
  // A call as what starts the servers will make it. It gets as far as the folder, which is not there.
  await expect(prepareStart(parts, "survival", savedStart(db, "survival"))).rejects.toMatchObject({ problem: "missing" });

  const now = new Map([["keep_inventory", "false"], ["pvp", "true"]]);
  const sent: string[] = [];
  const send = async (command: string) => {
    const [, name, value] = /gamerule (\w+)(?: (.+))?$/.exec(command)!;
    if (!now.has(name)) return `Incorrect argument for command\ngamerule ${name}<--[HERE]`;
    if (value) sent.push(`${name} ${value}`);
    if (value) now.set(name, value);
    // Someone else saves while the first rule is asked for.
    else if (name === "pvp") saveSettings(db, "survival", { rules: { keepInventory: false } }, null);
    return `Gamerule ${name} is currently set to: ${now.get(name)}`;
  };
  const rcon = { send } as unknown as Parameters<typeof setWorldRules>[0];
  expect(await setWorldRules(rcon, () => savedStart(db, "survival"), ["pvp", "keepInventory"])).toEqual({ pvp: "set", keepInventory: "set" });
  expect(new Set(sent)).toEqual(new Set(["pvp false"]));

  // Only while it is on, also where the settings say no whitelist.
  saveSettings(db, "survival", { game: { whitelist: false } }, null);
  for (const [since, line] of [["NULL", "white-list=false"], ["7", "white-list=true"]]) {
    db.exec(`INSERT OR REPLACE INTO maintenance (server, since, message, players, holds) VALUES ('survival', ${since}, '', '[]', 1)`);
    expect(serverProperties(savedStart(db, "survival"), "x").split("\n")).toContain(line);
  }

  db.exec("UPDATE servers SET removedAt = 1");
  for (const id of ["survival", "invented"]) expect(() => savedStart(db, id)).toThrow("not there any more");
});

test("a row with bans and without a Discord server reads as off", () => {
  const { put, read } = one();
  put("discord", { ...DEFAULT_SERVER_DISCORD, ban: true });
  expect(read().discord).toEqual(DEFAULT_SERVER_DISCORD);
});

test("the server says what its settings say", () => {
  const { db, read } = one();
  const seen = () => allServers({ db, config: readConfig({ SECRET_KEY }), clock: Date.now }).map(({ links, joinNote, maxPlayers }) => ({ links, joinNote, maxPlayers }));
  expect(seen()).toEqual([{ links: [], joinNote: "optional", maxPlayers: 20 }]);
  expect(saveSettings(db, "survival", { join: { links: false, note: "required" }, discord: {} }, null)).toEqual(["join"]);
  saveSettings(db, "survival", { game: { maxPlayers: 7 } }, null);
  expect(seen()).toEqual([{ links: null, joinNote: "required", maxPlayers: 7 }]);
  expect(read().discord).toEqual(DEFAULT_SERVER_DISCORD);
});

test("control characters become blanks, also those already in a row, and a line break stays", () => {
  const { db, put, read } = one();
  const texts: JoinPage["texts"] = { ...DEFAULT_JOIN_PAGE.texts, de: { ...DEFAULT_JOIN_PAGE.texts.de, heading: " Hallo\0\tdu ", intro: "Eins\r\nzwei\u001b[31m" } };
  saveSettings(db, "survival", { join: { texts } }, null);
  expect(read().join.texts.de).toMatchObject({ heading: "Hallo du", intro: "Eins\nzwei [31m" });
  put("join", { texts });
  expect(read().join.texts.de).toMatchObject({ heading: "Hallo du", intro: "Eins\nzwei [31m" });
});

test("settings go with their server, removed or deleted", () => {
  for (const sql of ["DELETE FROM servers WHERE id = 'survival'", "UPDATE servers SET removedAt = 1 WHERE id = 'survival'"]) {
    const { db, put, rows } = one();
    filler({ ...testParts(), db }).server("creative");
    db.exec("INSERT INTO settings VALUES ('creative', 'join', '{}')");
    put("join", "{}");
    put("discord", "{}");
    db.exec("UPDATE servers SET name = 'New name'");
    expect(rows()).toHaveLength(3);
    db.exec(sql);
    expect(rows()).toEqual(["join"]);
  }
});
