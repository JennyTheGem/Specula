import { expect, test } from "vitest";
import { migrate, openDb } from "./db.ts";

const version = (db: ReturnType<typeof openDb>) => db.pragma("user_version", { simple: true });

test("runs only the new migrations", () => {
  const db = openDb(":memory:");
  migrate(db, ["CREATE TABLE a (id INTEGER)"]);
  migrate(db, ["CREATE TABLE a (id INTEGER)", "CREATE TABLE b (id INTEGER)"]);
  expect(version(db)).toBe(2);
  expect(db.prepare("SELECT count(*) FROM b").pluck().get()).toBe(0);
});

test("a failing migration changes nothing", () => {
  const db = openDb(":memory:");
  expect(() => migrate(db, ["CREATE TABLE a (id INTEGER)", "nonsense"])).toThrow();
  expect(version(db)).toBe(0);
  expect(db.prepare("SELECT count(*) FROM sqlite_master").pluck().get()).toBe(0);
});

test("refuses a database from a newer Specula", () => {
  const db = openDb(":memory:");
  db.pragma("user_version = 5");
  expect(() => migrate(db, [])).toThrow(/Update Specula/);
});
