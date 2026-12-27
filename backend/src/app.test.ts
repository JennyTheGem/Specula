import { expect, test } from "vitest";
import { buildApp } from "./app.ts";
import { testParts } from "./testParts.ts";

test("health is ok with a working database and fails without one", async () => {
  const parts = testParts();
  const app = buildApp(parts);
  expect((await app.inject("/api/health")).json()).toEqual({ ok: true });
  parts.db.close();
  const failed = await app.inject("/api/health");
  expect(failed.statusCode).toBe(500);
  expect(failed.json()).toEqual({ error: "Something went wrong" });
});
