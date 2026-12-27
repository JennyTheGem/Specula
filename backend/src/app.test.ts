import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import { buildApp } from "./app.ts";
import { openDb } from "./db.ts";

test("health is ok with a working database and fails without one", async () => {
  const db = openDb(":memory:");
  const app = buildApp(db);
  expect((await app.inject("/api/health")).json()).toEqual({ ok: true });
  db.close();
  const failed = await app.inject("/api/health");
  expect(failed.statusCode).toBe(500);
  expect(failed.json()).toEqual({ error: "Something went wrong" });
});

test("only the log gets the text of an inner error", async () => {
  const lines: string[] = [];
  const app = buildApp(openDb(":memory:"), { logger: { stream: { write: (line: string) => void lines.push(line) } } });
  app.get("/file", () => readFile("no-such-folder/secret-name"));
  app.get("/nothing", () => Promise.reject(null));
  app.get("/busy", () => Promise.reject(Object.assign(new Error("secret-name"), { statusCode: 503 })));
  app.get("/library", () => Promise.reject(Object.assign(new Error("no such container: secret-name"), { statusCode: 404 })));
  app.post("/body", () => "ok");
  for (const url of ["/file", "/nothing", "/busy", "/library"]) {
    const { statusCode, body } = await app.inject(url);
    expect([url, statusCode, body]).toEqual([url, 500, '{"error":"Something went wrong"}']);
  }
  expect(lines.filter((line) => line.includes("secret-name"))).toHaveLength(3);
  const refused = await app.inject({ method: "POST", url: "/body", headers: { "content-type": "application/json" }, payload: "{" });
  expect(refused.json()).toMatchObject({ statusCode: 400, message: expect.stringContaining("not valid JSON") });
});
