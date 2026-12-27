import { expect, test } from "vitest";
import { buildApp } from "../app.ts";
import { testParts } from "../testParts.ts";

test("until the gate is built only the health check gets in, also for a route that says public", async () => {
  const app = buildApp(testParts());
  app.get("/open", { config: { access: "public" } }, () => "secret");
  for (const url of ["/", "/open", "/api", "/api/health/", "/api/session", "/API/HEALTH"]) {
    const { statusCode, body } = await app.inject(url);
    expect([url, statusCode, body]).toEqual([url, 403, '{"error":"forbidden"}']);
  }
  expect((await app.inject("/api/health")).json()).toEqual({ ok: true });
});
