import { expect, test } from "vitest";
import { buildApp } from "./app.ts";
import { openDb } from "./db.ts";

test("health is ok with a working database and fails without one", async () => {
  const db = openDb(":memory:");
  const app = buildApp(db);
  expect((await app.inject("/api/health")).json()).toEqual({ ok: true });
  db.close();
  expect((await app.inject("/api/health")).statusCode).toBe(500);
});
