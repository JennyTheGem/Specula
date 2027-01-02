import { readFile } from "node:fs/promises";
import Fastify from "fastify";
import { expect, test } from "vitest";
import { STRICT } from "../app.ts";
import { errors, Refusal } from "./errors.ts";

function bare() {
  const lines: string[] = [];
  const app = Fastify({ ...STRICT, logger: { stream: { write: (line: string) => void lines.push(line) } } });
  app.removeContentTypeParser("text/plain");
  errors(app);
  return { app, lines };
}
const config = { access: "public" } as const;

test("only the log gets the text of an inner error", async () => {
  const { app, lines } = bare();
  app.get("/file", { config }, () => readFile("no-such-folder/secret-name"));
  app.get("/nothing", { config }, () => Promise.reject(null));
  app.get("/busy", { config }, () => Promise.reject(Object.assign(new Error("secret-name"), { statusCode: 503 })));
  app.get("/library", { config }, () => Promise.reject(Object.assign(new Error("no such container: secret-name"), { statusCode: 404 })));
  for (const url of ["/file", "/nothing", "/busy", "/library"]) {
    const { statusCode, body } = await app.inject(url);
    expect([url, statusCode, body]).toEqual([url, 500, '{"error":"Something went wrong"}']);
  }
  expect(lines.filter((line) => line.includes("secret-name"))).toHaveLength(3);
});

test("a refusal is its code, and is no error for the log", async () => {
  const { app, lines } = bare();
  app.get("/wait", { config }, () => Promise.reject(new Refusal("wait", 2000)));
  app.get("/taken", { config }, () => {
    throw new Refusal("taken");
  });
  app.get("/nobody", { config }, () => Promise.reject(new Refusal("noSuchPlayer", undefined, "Nobody99")));
  expect((await app.inject("/nobody")).json()).toEqual({ error: "noSuchPlayer", player: "Nobody99" });
  const [wait, taken] = [await app.inject("/wait"), await app.inject("/taken")];
  expect([wait.statusCode, wait.body, taken.statusCode, taken.body]).toEqual([429, '{"error":"wait","waitFor":2000}', 409, '{"error":"taken"}']);
  expect(lines.filter((line) => line.includes('"level":50'))).toEqual([]);
});

test("a body is JSON of exactly the right form, and the answer repeats nothing of a wrong one", async () => {
  const { app } = bare();
  const body = { type: "object", required: ["admin"], additionalProperties: false, properties: { admin: { type: "boolean" } } };
  app.post("/body", { config, schema: { body } }, () => "ok");
  const send = async (payload: string, type = "application/json") => {
    const answer = await app.inject({ method: "POST", url: "/body", headers: { "content-type": type }, payload });
    return [answer.statusCode, answer.body];
  };
  expect(await send('{"admin":true}')).toEqual([200, "ok"]);
  for (const wrong of ["{", "", '{"admin":"true"}', '{"admin":1}', '{"admin":true,"owner":true}', '{"admin":true,"__proto__":{}}', "[]", "null"]) {
    expect([wrong, ...(await send(wrong))]).toEqual([wrong, 400, '{"error":"invalid"}']);
  }
  expect(await send('{"admin":true}', "text/plain")).toEqual([415, '{"error":"invalid"}']);
  expect(await send("admin=true", "application/x-www-form-urlencoded")).toEqual([415, '{"error":"invalid"}']);
  expect(await send(JSON.stringify({ admin: "x".repeat(65 * 1024) }))).toEqual([413, '{"error":"invalid"}']);
});
