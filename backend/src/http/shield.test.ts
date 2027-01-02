import { once } from "node:events";
import { connect } from "node:net";
import Fastify, { type InjectOptions } from "fastify";
import { expect, onTestFinished, test } from "vitest";
import { buildApp, STRICT } from "../app.ts";
import { readConfig, type Config } from "../config.ts";
import { SECRET_KEY, testParts } from "../testParts.ts";
import { errors, Refusal } from "./errors.ts";
import { notFound } from "./pages.ts";
import { LOGGER, shield, shieldOptions } from "./shield.ts";

const access = "public";
const PROXY = "192.0.2.1";
const PUBLIC = readConfig({ PUBLIC_URL: "https://specula.example.org", TRUSTED_PROXY: PROXY, SECRET_KEY });

/** The shield with routes that stand for the later ones. Behind it a gate that notes who gets that far and refuses /private. */
function shielded(config: Partial<Config> = {}) {
  let now = 5000;
  const parts = testParts({ config, steady: () => now });
  const lines: string[] = [];
  const reached: string[] = [];
  const app = Fastify({ ...STRICT, ...shieldOptions(parts.config), logger: { ...LOGGER, stream: { write: (line: string) => void lines.push(line) } } });
  shield(app, parts);
  app.addHook("onRequest", async (request) => {
    reached.push(request.address);
    if (request.routeOptions.url === "/private") throw new Refusal("signedOut");
  });
  for (const url of ["/api/health", "/api/open", "/private", "/join/:token"]) app.get(url, { config: { access } }, () => ({ ok: true }));
  app.get("/api/events", { config: { access: "stream" } }, () => ({ ok: true }));
  app.get("/kept", { config: { access } }, (_, reply) => reply.header("cache-control", "max-age=5").send("file"));
  app.get("/kept-broken", { config: { access } }, (_, reply) => {
    reply.header("cache-control", "max-age=5");
    throw new Refusal("unknown");
  });
  app.get("/broken/:token", { config: { access } }, () => Promise.reject(new Error("broken")));
  app.post("/api/change", { config: { access } }, () => ({ ok: true }));
  app.delete("/api/thing", { config: { access } }, () => ({ ok: true }));
  notFound(app);
  errors(app);
  // An undefined header is one that is missing.
  const ask = async ({ headers = {}, ...options }: InjectOptions) => (await app.inject({ ...options, headers: Object.fromEntries(Object.entries(headers).filter(([, value]) => value !== undefined)) })).statusCode;
  return { app, ask, lines, reached, move: (ms: number) => void (now += ms) };
}

const HOST = "localhost:9000";
const OWN = { host: HOST, origin: `http://${HOST}`, "x-specula": "1" };
const JSON_ = { "content-type": "application/json" };

test.each([
  ["from the own page", {}, 200],
  ["with a charset", { "content-type": "application/json; charset=utf-8" }, 200],
  ["from another page", { origin: "https://evil.example.org" }, 403],
  ["from another port", { origin: "http://localhost:9001" }, 403],
  ["over https, which it is not", { origin: `https://${HOST}` }, 403],
  ["from a page without an origin", { origin: "null" }, 403],
  ["without Origin", { origin: undefined }, 403],
  ["without x-specula", { "x-specula": undefined }, 403],
  ["with another x-specula", { "x-specula": "true" }, 403],
  ["as text", { "content-type": "text/plain" }, 400],
  ["as a form", { "content-type": "application/x-www-form-urlencoded" }, 400],
  ["as something close to JSON", { "content-type": "application/jsonp" }, 400],
  ["without a type", { "content-type": undefined }, 400],
])("a change %s: %s", async (_, headers, status) => {
  const { ask, reached } = shielded();
  expect(await ask({ method: "POST", url: "/api/change", headers: { ...OWN, ...JSON_, ...headers }, payload: "{}" })).toBe(status);
  expect(reached).toHaveLength(status === 200 ? 1 : 0);
});

test("a change without a body works, and one of an unknown address or method is checked too", async () => {
  const { ask } = shielded();
  expect(await ask({ method: "DELETE", url: "/api/thing", headers: OWN })).toBe(200);
  expect(await ask({ method: "DELETE", url: "/api/thing", headers: { host: HOST } })).toBe(403);
  for (const method of ["POST", "PUT", "OPTIONS", "TRACE"] as const) {
    expect(await ask({ method, url: "/nowhere", headers: { host: HOST } }), method).toBe(403);
    expect(await ask({ method, url: "/nowhere", headers: OWN }), method).toBe(404);
  }
});

test.each(["localhost", "LOCALHOST:1", "127.0.0.1:9000"])("only this computer: Host %s may call", async (host) => {
  expect(await shielded().ask({ url: "/api/open", headers: { host } })).toBe(200);
});

test.each(["evil.example.org", "localhost.example.org", "127.0.0.1.example.org", "localhost:80@example.org", "localhost:", "192.0.2.5", "localhost, evil.example.org"])("Host %s may not, except for the health check", async (host) => {
  const { app, ask, reached } = shielded();
  expect(await ask({ url: "/api/open", headers: { host, "x-forwarded-host": "localhost" } })).toBe(403);
  expect(reached).toEqual([]);
  const health = await app.inject({ url: "/api/health", headers: { host } });
  expect([health.statusCode, health.body]).toEqual([200, '{"ok":true}']);
});

test("with a public address only that one counts", async () => {
  const { ask } = shielded(PUBLIC);
  const send = (host: string, headers = {}) => ask({ method: "POST", url: "/api/change", remoteAddress: PROXY, headers: { ...OWN, ...JSON_, host, origin: "https://specula.example.org", ...headers }, payload: "{}" });
  expect(await send("specula.example.org")).toBe(200);
  expect(await send("Specula.example.org:443", { "x-forwarded-host": "specula.example.org" })).toBe(200);
  for (const host of ["specula.example.org:80", "localhost", "evil.example.org"]) expect(await send(host), host).toBe(403);
  expect(await send("specula.example.org", { origin: "http://specula.example.org" })).toBe(403);
  expect(await send("specula.example.org", { "x-forwarded-host": "evil.example.org" })).toBe(403);
  expect(await send("evil.example.org", { "x-forwarded-host": "specula.example.org" })).toBe(403);
});

test("the stream and a socket only open for the own page", async () => {
  const { ask } = shielded();
  const stream = (headers: InjectOptions["headers"]) => ask({ url: "/api/events", headers: { host: HOST, ...headers } });
  // What a browser sends, an old browser, a script.
  for (const own of [{ "sec-fetch-site": "same-origin" }, {}, { origin: OWN.origin }]) expect(await stream(own)).toBe(200);
  for (const other of [{ origin: "https://evil.example.org" }, { origin: "" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "none" }]) expect(await stream(other), JSON.stringify(other)).toBe(403);
  const socket = (origin?: string) => ask({ url: "/api/open", headers: { host: HOST, connection: "Upgrade", upgrade: "websocket", ...(origin && { origin }) } });
  expect([await socket(OWN.origin), await socket("https://evil.example.org"), await socket()]).toEqual([200, 403, 403]);
});

test("without a proxy nobody's word about an address counts", async () => {
  const { ask, reached } = shielded();
  expect(await ask({ url: "/api/open", remoteAddress: "::ffff:127.0.0.1", headers: { host: HOST, "x-forwarded-for": "203.0.113.7" } })).toBe(200);
  expect(reached).toEqual(["127.0.0.1"]);
});

test("one address may connect without a public address too, and then nobody's word about another one counts", async () => {
  const { ask, reached, lines } = shielded({ trustedProxy: PROXY });
  const send = (remoteAddress: string) => ask({ url: "/api/open", remoteAddress, headers: { host: HOST, "x-forwarded-for": "203.0.113.7" } });
  expect([await send(PROXY), await send("203.0.113.66")]).toEqual([200, 403]);
  expect(await ask({ url: "/api/open", remoteAddress: PROXY, headers: { host: HOST } })).toBe(200);
  expect(reached).toEqual([PROXY, PROXY]);
  expect(lines.join()).not.toContain("X-Forwarded-For");
});

test.each(["http://localhost:9000", "http://127.0.0.1:9000", "http://[::1]:9000"])("with %s as the public address nobody's word about an address counts, and nobody is told to send one", async (url) => {
  const { ask, reached, lines } = shielded(readConfig({ PUBLIC_URL: url, TRUSTED_PROXY: PROXY, SECRET_KEY }));
  const send = (headers: InjectOptions["headers"], remoteAddress = PROXY) => ask({ method: "POST", url: "/api/change", remoteAddress, headers: { ...OWN, ...JSON_, host: new URL(url).host, origin: url, ...headers }, payload: "{}" });
  for (const forwarded of ["203.0.113.7", "203.0.113.8, 203.0.113.9", "evil", undefined]) expect(await send({ "x-forwarded-for": forwarded })).toBe(200);
  expect(reached.splice(0)).toEqual(Array(4).fill(PROXY));
  expect(lines).toEqual([]);
  // Who may call stays as it is.
  expect(await send({}, "203.0.113.66")).toBe(403);
  for (const headers of [{ host: "localhost:9001" }, { host: "evil.example.org" }, { origin: "http://localhost:9001" }, { "x-forwarded-host": "evil.example.org" }]) expect(await send(headers), JSON.stringify(headers)).toBe(403);
  expect(reached).toEqual([]);
});

test("a name that only looks like this computer has a proxy, and its word counts", async () => {
  for (const name of ["localhost.example.org", "localhost."]) {
    const { ask, reached } = shielded(readConfig({ PUBLIC_URL: `http://${name}`, ALLOW_PLAIN_HTTP: "yes", TRUSTED_PROXY: PROXY, SECRET_KEY }));
    expect(await ask({ url: "/api/open", remoteAddress: PROXY, headers: { host: name, "x-forwarded-for": "203.0.113.7" } })).toBe(200);
    expect(reached).toEqual(["203.0.113.7"]);
  }
});

test("the address stays known when the browser is gone before the answer", async () => {
  const parts = testParts();
  const app = Fastify(shieldOptions(parts.config));
  onTestFinished(() => app.close());
  shield(app, parts);
  const address = new Promise((resolve) => {
    app.get("/slow", { config: { access } }, async (request, reply) => {
      const gone = once(reply.raw, "close");
      socket.destroy();
      await gone;
      resolve(request.address);
    });
  });
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address() as { port: number };
  const socket = connect(port, "127.0.0.1", () => socket.write("GET /slow HTTP/1.1\r\nHost: localhost\r\n\r\n"));
  expect(await address).toBe("127.0.0.1");
});

test("with a proxy only that one connects, and its last forwarded address counts", async () => {
  const { app, ask, lines, reached, move } = shielded(PUBLIC);
  const send = (remoteAddress: string, forwarded?: string | string[], url = "/api/open") => ask({ url, remoteAddress, headers: { host: "specula.example.org", "x-forwarded-for": forwarded } });
  expect(await send("203.0.113.66", PROXY)).toBe(403);
  expect(reached).toEqual([]);
  const told = lines.filter((line) => line.includes('"level":40'));
  expect(told).toHaveLength(1);
  expect(told[0]).toContain("203.0.113.66");
  expect(told[0]).toContain("TRUSTED_PROXY");
  expect(await send("203.0.113.66", undefined, "/api/health")).toBe(200);
  // At most one line a minute, however often they come.
  const warnings = () => lines.filter((line) => line.includes("TRUSTED_PROXY")).length;
  move(59_999);
  for (let i = 0; i < 20; i++) expect(await send("203.0.113.67")).toBe(403);
  expect(warnings()).toBe(1);
  move(1);
  expect([await send("203.0.113.67"), warnings()]).toEqual([403, 2]);
  reached.length = 0;

  for (const forwarded of ["203.0.113.7", "evil, 203.0.113.7", "::ffff:203.0.113.7", `203.0.113.8, ${PROXY}`]) expect(await send(`::ffff:${PROXY}`, forwarded)).toBe(200);
  expect(reached.splice(0)).toEqual(["203.0.113.7", "203.0.113.7", "203.0.113.7", PROXY]);
  expect(lines.filter((line) => line.includes("X-Forwarded-For"))).toEqual([]);
  for (const forwarded of ["evil", "203.0.113.9:80", "", undefined, "203.0.113.7, unknown"]) expect(await send(PROXY, forwarded)).toBe(200);
  expect(reached).toEqual(Array(5).fill(PROXY));
  expect(lines.filter((line) => line.includes("X-Forwarded-For"))).toHaveLength(1);
  // An error says where it came from.
  expect(await send(PROXY, "203.0.113.7", "/broken/a-mark?a-mark")).toBe(500);
  expect(JSON.parse(lines.at(-1)!)).toMatchObject({ level: 50, req: { method: "GET", address: "203.0.113.7", route: "/broken/:token" }, err: { message: "broken" } });
  expect(lines.join()).not.toContain("a-mark");
  await app.close();
});

const ALWAYS = ["content-security-policy", "x-content-type-options", "referrer-policy", "permissions-policy", "cross-origin-opener-policy", "cross-origin-resource-policy", "x-robots-tag", "cache-control"];

test("every answer has the headers, also what the gate, Fastify or nobody answers", async () => {
  const { app } = shielded();
  const own = { host: HOST };
  const answers: [InjectOptions, number][] = [
    [{ url: "/api/open", headers: own }, 200],
    [{ url: "/%61pi/open", headers: own }, 200],
    [{ url: "/api/events", headers: own }, 200],
    [{ url: "/api/health" }, 200],
    [{ url: "/private", headers: own }, 401],
    [{ url: "/api/open", headers: { host: "evil.example.org" } }, 403],
    [{ url: "/nowhere", headers: own }, 404],
    [{ url: "/%", headers: own }, 400],
    [{ url: `/join/${"a".repeat(101)}`, headers: own }, 414],
    [{ method: "POST", url: "/api/change", headers: { ...OWN, ...JSON_ }, payload: "{" }, 400],
    [{ method: "POST", url: "/api/change", headers: { ...OWN, ...JSON_ }, payload: "1".repeat(65 * 1024) }, 413],
  ];
  for (const [request, status] of answers) {
    const { statusCode, headers, body } = await app.inject(request);
    expect([request.url, statusCode]).toEqual([request.url, status]);
    expect(ALWAYS.filter((name) => headers[name] === undefined), String(request.url)).toEqual([]);
    expect([headers["cache-control"], headers["x-robots-tag"]]).toEqual(["no-store", "noindex"]);
    if (status >= 400) expect(Object.keys(JSON.parse(body))).toEqual(["error"]);
  }
  const { headers } = await app.inject({ url: "/api/open", headers: own });
  expect(headers["content-security-policy"]).toMatch(/(^|; )script-src 'self';.*frame-ancestors 'none'/);
  expect(headers["strict-transport-security"]).toBeUndefined();
});

test("a route may keep its own time, but an error is never kept", async () => {
  const { app } = shielded();
  const kept = async (url: string) => (await app.inject({ url, headers: { host: HOST } })).headers["cache-control"];
  expect([await kept("/kept"), await kept("/kept-broken")]).toEqual(["max-age=5", "no-store"]);
});

test("over https browsers are told to stay there", async () => {
  const { headers } = await shielded(PUBLIC).app.inject({ url: "/api/health" });
  expect(headers["strict-transport-security"]).toBe("max-age=31536000");
});

test("what is no HTTP gets a short answer with the headers, and the log holds nothing of ordinary requests", async () => {
  const { app, lines } = shielded();
  onTestFinished(() => app.close());
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address() as { port: number };
  const raw = (text: string) =>
    new Promise<string>((resolve) => {
      let answer = "";
      const socket = connect(port, "127.0.0.1", () => socket.write(text));
      socket.on("data", (part) => (answer += part)).on("close", () => resolve(answer)).on("error", () => {});
    });
  for (const host of ["HTTP/1.1\r\nHost:", "HTTP/1.0"]) expect(await raw(`GET /api/open ${host}\r\nConnection: close\r\n\r\n`)).toMatch(/^HTTP\/1\.1 403 /);
  const broken = await raw("GET /a-mark HTTP/1.1\r\nHost: localhost\r\na-mark a-mark\r\n\r\n");
  expect(broken).toMatch(/^HTTP\/1\.1 400 Bad Request\r\n/);
  for (const name of ALWAYS) expect(broken).toContain(`\r\n${name}: `);
  expect(broken).toMatch(/\r\n\r\n\{"error":"invalid"\}$/);
  expect(await raw(`GET / HTTP/1.1\r\nHost: localhost\r\nX-Long: ${"a-mark".repeat(4000)}\r\n\r\n`)).toMatch(/^HTTP\/1\.1 431 /);

  const own = { host: HOST, cookie: "specula=a-mark", authorization: "a-mark", "x-forwarded-for": "a-mark" };
  for (const url of ["/join/a-mark?token=a-mark", "/a-mark", "/%a-mark", "/api/open?a-mark"]) await app.inject({ url, headers: own });
  await app.inject({ url: "/a-mark", headers: { ...own, host: "a-mark", origin: "a-mark" } });
  await app.inject({ method: "POST", url: "/api/change", headers: { ...own, ...OWN, ...JSON_ }, payload: '{"password":"a-mark"' });
  // Gone in the middle of a body, or a broken one.
  const change = `POST /api/change HTTP/1.1\r\n${Object.entries({ ...OWN, ...JSON_ }).map(([name, value]) => `${name}: ${value}\r\n`).join("")}`;
  await raw(`${change}Transfer-Encoding: chunked\r\n\r\na-mark`);
  await new Promise<void>((resolve) => {
    app.server.once("request", (request) => request.once("close", resolve).once("data", () => socket.destroy()));
    const socket = connect(port, "127.0.0.1", () => socket.write(`${change}Content-Length: 100\r\n\r\n{"a-mark`));
  });
  await app.inject({ url: "/api/open", headers: own });
  // Or strangers could fill the disk with it.
  expect(lines.filter((line) => !line.includes("Server listening"))).toEqual([]);
});

test("a request has a minute to arrive", () => {
  expect(buildApp(testParts()).server.requestTimeout).toBe(60_000);
});

test("in the app it refuses before anything reads a session", async () => {
  const lines: string[] = [];
  const app = buildApp(testParts({ config: PUBLIC }), { logger: { stream: { write: (line: string) => void lines.push(line) } } });
  expect((await app.inject({ url: "/api/session", remoteAddress: "203.0.113.66" })).statusCode).toBe(403);
  // The gate, had it been first, would have refused without a word.
  expect(lines.join()).toContain("TRUSTED_PROXY");
});
