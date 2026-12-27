import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request, type IncomingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { expect, onTestFinished, test } from "vitest";
import { STRICT } from "../app.ts";
import { testParts } from "../testParts.ts";
import { errors } from "./errors.ts";
import { notFound, pages } from "./pages.ts";
import { shield, shieldOptions } from "./shield.ts";

/** A built frontend, with secrets right beside it. */
async function built(files: Record<string, string> = { "index.html": "the app", "theme.js": "theme", "assets/app-1a2b.js": "script", "sample-map.html": "the map" }) {
  const root = mkdtempSync(join(tmpdir(), "specula-pages-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries({ ".env": "SECRET", "dist-old/index.html": "SECRET", ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`dist/${name}`, text])) })) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const parts = testParts();
  const app = Fastify({ ...STRICT, ...shieldOptions(parts.config) });
  shield(app, parts);
  pages(app, parts, join(root, "dist"));
  notFound(app);
  errors(app);
  onTestFinished(() => app.close());
  await app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = app.server.address() as { port: number };
  /** The address goes out as it is, fetch and inject would tidy it. */
  const get = (path: string, headers = {}) =>
    new Promise<{ statusCode?: number; body: string; headers: IncomingHttpHeaders }>((resolve, reject) => {
      request({ port, path, headers, host: "127.0.0.1", agent: false }, (answer) => {
        let body = "";
        answer.on("data", (part) => (body += part)).on("end", () => resolve({ statusCode: answer.statusCode, body, headers: answer.headers }));
      }).on("error", reject).end();
    });
  return { root, get };
}

test("files are sent, every other address opens the app", async () => {
  const { get } = await built();
  for (const url of ["/", "/index.html", "/servers/survival/settings", "/join/abc?x=1", "/assets/gone.js", "/API/session", "/apis", "/constructor", "/__proto__"]) {
    const { statusCode, body, headers } = await get(url);
    expect([url, statusCode, body, headers["content-type"], headers["cache-control"]]).toEqual([url, 200, "the app", "text/html; charset=utf-8", "no-store"]);
  }
  const script = await get("/assets/app-1a2b.js");
  expect([script.body, script.headers["cache-control"]]).toEqual(["script", "public, max-age=31536000, immutable"]);
  expect(script.headers["content-type"]).toContain("javascript");
  const theme = await get("/theme.js");
  expect([theme.body, theme.headers["cache-control"], theme.headers["x-content-type-options"]]).toEqual(["theme", "no-cache", "nosniff"]);
});

test("the map runs shut off, in a frame of the app only", async () => {
  const policy = (await (await built()).get("/sample-map.html")).headers["content-security-policy"];
  expect(policy).toContain("sandbox allow-scripts;");
  expect(policy).toContain("frame-ancestors 'self'");
});

test("inside /api an unknown address is JSON", async () => {
  const { get } = await built();
  for (const url of ["/api", "/api/", "/api/nothing", "/api/index.html", "/%61pi/nothing", "/api/../theme.js"]) {
    const { statusCode, body } = await get(url);
    expect([url, statusCode, body]).toEqual([url, 404, '{"error":"unknown"}']);
  }
});

test("no address reaches a file outside", async () => {
  const { get } = await built();
  const ways = ["/../.env", "/..%2f.env", "/%2e%2e/.env", "/%2e%2e%2f.env", "/..%5c.env", "/%2e%2e%5c.env", "/..\\.env", "/.env", "/assets/../../.env", "/assets/%2e%2e/%2e%2e/.env", "/../dist-old/index.html", "/..%2fdist-old%2findex.html", "/%252e%252e/.env", "/.env%00.js", "/theme.js%00", "//.env", "/./../.env", "/%43:/Windows/win.ini", "/%2fetc%2fpasswd", "/theme.js::$DATA"];
  for (const url of ways) {
    const { statusCode, body } = await get(url);
    expect([url, statusCode, body]).toEqual([url, 200, "the app"]);
  }
});

test("without a build nothing opens, and it still starts", async () => {
  const { get } = await built({});
  for (const url of ["/", "/theme.js", "/api/nothing"]) {
    const { statusCode, body } = await get(url);
    expect([url, statusCode, body]).toEqual([url, 404, '{"error":"unknown"}']);
  }
});

test("a file that did not change is not sent again, and no header makes an error of ours", async () => {
  const { get } = await built();
  const { headers } = await get("/theme.js");
  expect((await get("/theme.js", { "if-none-match": headers.etag })).statusCode).toBe(304);
  for (const odd of [{ range: "bytes=999-" }, { "if-match": '"x"' }, { "if-unmodified-since": "Mon, 01 Jan 2001 00:00:00 GMT" }]) expect((await get("/theme.js", odd)).body).toBe("theme");
});

test("a file that is gone meanwhile is a short 404 that nobody keeps", async () => {
  const { get, root } = await built();
  rmSync(join(root, "dist/assets/app-1a2b.js"));
  const { statusCode, body, headers } = await get("/assets/app-1a2b.js");
  expect([statusCode, body, headers["cache-control"]]).toEqual([404, '{"error":"unknown"}', "no-store"]);
});
