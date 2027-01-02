import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { openDb } from "./db.ts";
import { ABOUT_SERVERS, forgetServer } from "./forgetServer.ts";

test("every table with a column for a server says what becomes of it when one is removed", () => {
  const db = openDb(":memory:");
  const tables = db.prepare<[], string>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'servers'").pluck().all();
  const about = tables.filter((table) => {
    const columns = db.pragma(`table_info(${table})`) as { name: string }[];
    const points = db.pragma(`foreign_key_list(${table})`) as { table: string }[];
    return columns.some(({ name }) => /^server(id)?$/i.test(name)) || points.some(({ table }) => table === "servers");
  });
  expect(Object.keys(ABOUT_SERVERS).sort()).toEqual(about.sort());
});

test("a removed server keeps its row and the log, everything else of it goes, and nothing of another one", () => {
  const db = openDb(":memory:");
  db.exec(`INSERT INTO accounts (id, name, hash, admin, ownPassword, createdAt) VALUES ('a', 'mira', 'x', 0, 1, 0);
    INSERT INTO servers (id, name, type, version, memory, port, createdAt, online) VALUES ('one', 'One', 'Vanilla', '1.21.11', 4, 25565, 0, '[1]'), ('one-2', 'Two', 'Vanilla', '1.21.11', 4, 25566, 0, '[2]');
    INSERT INTO roles VALUES ('a', 'one', 'helper'), ('a', 'one-2', 'admin');
    INSERT INTO commands VALUES ('c1', 'one', 'Day', 'time set day'), ('c2', 'one-2', 'Day', 'time set day');
    INSERT INTO whitelist VALUES ('one', '${"1".repeat(36)}', 'Mossfox'), ('one-2', '${"1".repeat(36)}', 'Mossfox');
    INSERT INTO seenPlayers (server, uuid, name, firstSeen, lastSeen) VALUES ('one', '00000000-0000-4000-8000-000000000001', 'Mossfox', 0, 0), ('one-2', '00000000-0000-4000-8000-000000000001', 'Mossfox', 0, 0);
    INSERT INTO discordNames VALUES ('one', 'u', 'Mossfox', '1', 'mo.ss'), ('one-2', 'u', 'Mossfox', '1', 'mo.ss');
    INSERT INTO declines VALUES ('one', '1', 0), ('one-2', '1', 0);
    INSERT INTO bans (server, uuid, name, source) VALUES ('one', '${"1".repeat(36)}', 'Mossfox', 'Rcon'), ('one-2', '${"1".repeat(36)}', 'Mossfox', 'Rcon');
    INSERT INTO operators VALUES ('one', '${"1".repeat(36)}', 'Mossfox'), ('one-2', '${"1".repeat(36)}', 'Mossfox');
    INSERT INTO maintenance VALUES ('one', 1, 1, '', '[]', 1), ('one-2', NULL, NULL, '', '[]', 0);
    INSERT INTO banTries VALUES ('one', 'u', ''), ('one-2', 'u', '');
    INSERT INTO playerMessages (server, discordId, uuid, name, accepted, language, at) VALUES ('one', '1', 'u', 'Mossfox', 1, 'en', 0), ('one-2', '1', 'u', 'Mossfox', 1, 'en', 0);
    INSERT INTO settings VALUES ('one', 'join', '{}'), ('one', 'discord', '{}'), ('one-2', 'join', '{}');
    INSERT INTO joinLinks (tokenHash, server, createdAt, id, name, note, maker) VALUES (zeroblob(32), 'one', 0, 'l1', '', 'off', 'a'), (randomblob(32), 'one-2', 0, 'l2', '', 'off', 'a');
    INSERT INTO joinAnswers (tokenHash, server, request, uuid, name, at) VALUES (zeroblob(32), 'one', 1, 'u', 'Mossfox', 0), (randomblob(32), 'one-2', 2, 'u', 'Mossfox', 0);
    INSERT INTO joinRequests (server, uuid, name, at) VALUES ('one', 'u', 'Mossfox', 0), ('one-2', 'u', 'Mossfox', 0);
    INSERT INTO playHours VALUES ('one', 0, 1), ('one-2', 0, 1);
    INSERT INTO visits VALUES ('one', 'u', 0, 1), ('one-2', 'u', 0, 1);
    INSERT INTO secrets VALUES ('rconPassword one', x'00'), ('rconPassword one-2', x'00');
    INSERT INTO backups (server, number, at, bytes) VALUES ('one', 3, 0, 9);
    INSERT INTO activity (at, kind, name, server, serverName, details) VALUES (0, 'serverAdded', 'server', 'one', 'One', '{}')`);
  forgetServer(db, "one", 7);
  expect(db.prepare("SELECT id, removedAt, online FROM servers ORDER BY id").raw().all()).toEqual([["one", 7, null], ["one-2", null, "[2]"]]);
  expect(db.prepare("SELECT server FROM roles").pluck().all()).toEqual(["one-2"]);
  expect(db.prepare("SELECT server FROM settings").pluck().all()).toEqual(["one-2"]);
  expect(db.prepare("SELECT id FROM commands").pluck().all()).toEqual(["c2"]);
  expect(db.prepare("SELECT server FROM joinLinks").pluck().all()).toEqual(["one-2"]);
  expect(db.prepare("SELECT server FROM joinRequests").pluck().all()).toEqual(["one-2"]);
  for (const table of ["whitelist", "seenPlayers", "visits", "discordNames", "declines", "joinAnswers", "bans", "banTries", "playerMessages", "operators", "maintenance", "playHours"]) expect(db.prepare(`SELECT server FROM ${table}`).pluck().all()).toEqual(["one-2"]);
  expect(db.prepare("SELECT purpose FROM secrets").pluck().all()).toEqual(["rconPassword one-2"]);
  expect(db.prepare("SELECT server FROM activity").pluck().all()).toEqual(["one"]);
  expect(db.prepare("SELECT server, number FROM backups").raw().all()).toEqual([["one", 3]]);
});

test("only serverControl.ts controls servers through the Docker helper, usage.ts only reads stats", () => {
  const read = (file: string) => readFileSync(join(import.meta.dirname, file), "utf8");
  const files = readdirSync(import.meta.dirname, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
  expect(files.filter((file) => read(file).includes("openDockerHelper(")).sort()).toEqual(["dockerHelper.ts", "serverControl.ts", "usage.ts"]);
  // What is left of usage.ts without these may not name the helper, so no other call and no second name for it.
  const rest = [
    'import { DockerError, openDockerHelper, type DockerHelper } from "./dockerHelper.ts";',
    'helper: Pick<DockerHelper, "stats"> | null = config.helperSocket === null ? null : openDockerHelper(config.helperSocket)',
    "if (!helper) return;",
    "await helper!.stats(id)",
  ].reduce((text, allowed) => text.replace(allowed, ""), read("usage.ts").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ""));
  expect(rest.match(/.*(\bhelper\b|dockerHelper).*/gi)).toBeNull();
});
