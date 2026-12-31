import { get } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, onTestFinished, test } from "vitest";
import { StartError } from "../config.ts";
import { LOGGER } from "../http/shield.ts";
import { BOT_SECRET, SECRET_KEY, testParts } from "../testParts.ts";
import { buildDoor } from "./door.ts";

const open = (options?: Parameters<typeof buildDoor>[1]) => buildDoor(testParts({ config: { botSecret: BOT_SECRET } }), options)!;
const RIGHT = `Bearer ${BOT_SECRET}`;
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;

test.each<[string, Record<string, string>]>([
  ["nothing", {}],
  ["nothing in it", { authorization: "" }],
  ["another secret", { authorization: `Bearer ${SECRET_KEY}` }],
  ["a shorter one", { authorization: RIGHT.slice(0, -1) }],
  ["a longer one", { authorization: `${RIGHT}a` }],
  ["the secret alone", { authorization: BOT_SECRET }],
  ["the secret as a password", { authorization: `Basic ${BOT_SECRET}` }],
  ["the secret as a cookie", { cookie: `specula=${BOT_SECRET}; authorization=${RIGHT}` }],
  ["the secret in another header", { "x-authorization": RIGHT, "proxy-authorization": RIGHT }],
])("with %s it is 401 for every method and address", async (_, headers) => {
  const door = open();
  for (const method of METHODS) {
    for (const url of ["/", "/stream", "/state", "/api/health", "/nowhere", "/%", `/stream?authorization=${encodeURIComponent(RIGHT)}`]) {
      const { statusCode, body, headers: sent } = await door.inject({ method, url, headers });
      expect([method, url, statusCode, body, sent["cache-control"]]).toEqual([method, url, 401, method === "HEAD" ? expect.any(String) : '{"error":"signedOut"}', "no-store"]);
    }
  }
});

test("it is 401 before the body is read, whatever is in it", async () => {
  const door = open();
  // A body that nobody read keeps its connection a while.
  onTestFinished(() => (door.server.closeAllConnections(), door.close()));
  await door.listen({ port: 0, host: "127.0.0.1" });
  const call = async (body: string | ReadableStream, type = "application/json") => (await fetch(`http://127.0.0.1:${(door.server.address() as AddressInfo).port}/state`, { method: "PUT", body, headers: { "content-type": type }, duplex: "half" } as RequestInit)).status;
  expect([await call("{"), await call("x", "text/plain"), await call("x".repeat(1024 * 1024))]).toEqual([401, 401, 401]);
  // One that never ends gets its answer too.
  expect(await call(new ReadableStream({ start: (body) => body.enqueue(new Uint8Array([123])) }))).toBe(401);
});

test("with the secret an unknown address is 404, and a browser gets nothing", async () => {
  const door = open();
  const ask = async (url: string, more = {}) => {
    const { statusCode, body, headers } = await door.inject({ url, headers: { authorization: RIGHT, ...more } });
    return [url, statusCode, body, headers["cache-control"]];
  };
  for (const url of ["/", "/api/health", "/api/session", "/%"]) expect(await ask(url)).toEqual([url, 404, '{"error":"unknown"}', "no-store"]);
  for (const url of ["/stream", "/nowhere", "/%"]) for (const origin of ["http://localhost:8080", "null", ""]) expect(await ask(url, { origin })).toEqual([url, 403, '{"error":"forbidden"}', "no-store"]);
});

test("a call that expects something of the server is checked like any other", async () => {
  const door = open();
  onTestFinished(() => door.close());
  await door.listen({ port: 0, host: "127.0.0.1" });
  const { port } = door.server.address() as AddressInfo;
  const status = (headers: Record<string, string>) =>
    new Promise((resolve) => get({ port, host: "127.0.0.1", path: "/nowhere", agent: false, headers: { expect: "200-maybe", ...headers } }, (answer) => resolve(answer.resume().statusCode)));
  expect([await status({}), await status({ authorization: RIGHT })]).toEqual([401, 404]);
});

test("the log has nothing of the secret or the address, also when a handler throws", async () => {
  const lines: string[] = [];
  const door = open({ logger: { ...LOGGER, stream: { write: (line: string) => void lines.push(line) } } });
  door.get("/broken", () => Promise.reject(new Error("broken inside")));
  const { statusCode, body } = await door.inject({ url: "/broken?a-mark", headers: { authorization: RIGHT } });
  expect([statusCode, body]).toEqual([500, '{"error":"Something went wrong"}']);
  await door.inject({ url: `/${encodeURIComponent(BOT_SECRET)}`, headers: { authorization: `${RIGHT}x` } });
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain("broken inside");
  expect(lines[0]).not.toMatch(new RegExp(`a-mark|${BOT_SECRET.slice(0, 20)}`));
});

test("no secret is no door, a broken one or that of the database stops the start", () => {
  const build = (botSecret: string) => buildDoor(testParts({ config: { botSecret } }));
  expect(build("")).toBeNull();
  for (const wrong of ["x", BOT_SECRET.slice(1), ` ${BOT_SECRET}`, `${BOT_SECRET}\n`, Buffer.alloc(31).toString("base64"), Buffer.alloc(33).toString("base64"), SECRET_KEY]) {
    expect(() => build(wrong), wrong).toThrow(StartError);
    expect(() => build(wrong), wrong).toThrow(/^BOT_SECRET is [^\n]+\.$/);
  }
});
