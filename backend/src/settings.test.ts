import { expect, test } from "vitest";
import { DEFAULT_JOIN_PAGE, type JoinPage } from "../../shared/joinPage.ts";
import { DEFAULT_SERVER_DISCORD } from "../../shared/serverDiscord.ts";
import { readConfig } from "./config.ts";
import { allServers } from "./servers.ts";
import { readSettings, saveSettings, SECTIONS } from "./settings.ts";
import { filler } from "./testAccounts.ts";
import { SECRET_KEY, testParts } from "./testParts.ts";

const GUILD = "100000000000000001";
const FIRST = { join: DEFAULT_JOIN_PAGE, discord: DEFAULT_SERVER_DISCORD };

/** One server, and a way to put any text into its rows. */
function one() {
  const { db, ...parts } = testParts();
  filler({ db, ...parts }).server("survival");
  const put = (section: string, value: unknown) => db.prepare("INSERT OR REPLACE INTO settings VALUES ('survival', ?, ?)").run(section, typeof value === "string" ? value : JSON.stringify(value));
  return { db, put, rows: () => db.prepare("SELECT section FROM settings").pluck().all(), read: () => readSettings(db, "survival") };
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
    discord: { ...DEFAULT_SERVER_DISCORD, guild: GUILD, whitelist: false, events: { ...DEFAULT_SERVER_DISCORD.events, started: false } },
    join: { ...DEFAULT_JOIN_PAGE, look: { background: null, form: "center" }, texts: { ...DEFAULT_JOIN_PAGE.texts, en: { ...DEFAULT_JOIN_PAGE.texts.en, heading: "Hello" } } },
  });
});

test.each(["", "{", "null", "5", '"text"', "[]", "[[]]", "{}", '{"events":null,"texts":null,"look":7}', '{"__proto__":{"links":false},"constructor":1}', '{"texts":{"en":[],"de":{"heading":5}}}'])("a broken row %s is the default and never a crash", (text) => {
  const { put, read } = one();
  put("discord", text);
  put("join", text);
  put("later", text);
  expect(read()).toEqual(FIRST);
});

test("a wrong part of a row loses only itself", () => {
  const { put, read } = one();
  put("discord", { ...DEFAULT_SERVER_DISCORD, guild: GUILD, role: 7, channel: "<#1>", ban: "yes", status: false, events: { ...DEFAULT_SERVER_DISCORD.events, crashed: 1, backup: false } });
  put("join", { links: false, note: "maybe", look: { background: { url: "https://example.org/x.png" }, form: "left" }, texts: { en: { heading: "x".repeat(61), intro: "Hello" }, de: 1 } });
  expect(read()).toEqual({
    discord: { ...DEFAULT_SERVER_DISCORD, guild: GUILD, status: false, events: { ...DEFAULT_SERVER_DISCORD.events, backup: false } },
    join: { ...DEFAULT_JOIN_PAGE, links: false, texts: { ...DEFAULT_JOIN_PAGE.texts, en: { ...DEFAULT_JOIN_PAGE.texts.en, intro: "Hello" } } },
  });
});

test("the server says what its settings say", () => {
  const { db, read } = one();
  const seen = () => allServers(db, readConfig({ SECRET_KEY })).map(({ links, joinNote }) => ({ links, joinNote }));
  expect(seen()).toEqual([{ links: [], joinNote: "optional" }]);
  expect(saveSettings(db, "survival", { join: { links: false, note: "required" }, discord: {} }, null)).toEqual(["join"]);
  expect(seen()).toEqual([{ links: null, joinNote: "required" }]);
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
