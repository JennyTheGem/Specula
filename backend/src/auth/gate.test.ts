import { existsSync } from "node:fs";
import { expect, test } from "vitest";
import { buildApp } from "../app.ts";
import { BUILT } from "../http/pages.ts";
import { browser, filledApp, openLimits } from "../testAccounts.ts";
import { testParts } from "../testParts.ts";
import { askAgain, type RouteAccess } from "./gate.ts";
import { STRANGER_CALLS } from "./limits.ts";

// What each route answers a stranger, helper, moderator, someone who is admin of survival and helper of creative, overall admin, another owner and the main owner, then a stranger before the setup. "in" is let in, whatever it says then.
// Every route needs its line. :server is survival, where the first three have their role. HEAD is the same as GET.
const LINES: Record<string, string> = {
  "GET /api/health": "in in in in in in in - in",
  "GET /api/session": "in in in in in in in - in",
  "POST /api/session": "in in in in in in in - in",
  "POST /api/session/code": "in in in in in in in - in",
  "DELETE /api/session": "in in in in in in in - in",
  "POST /api/session/confirm": "signedOut in in in in in in - signedOut",
  "POST /api/session/password": "signedOut in in in in in in - signedOut",
  "GET /api/session/two-factor": "signedOut in in in in in in - signedOut",
  "POST /api/session/two-factor": "signedOut in in in in in in - signedOut",
  "POST /api/session/two-factor/finish": "signedOut in in in in in in - signedOut",
  "POST /api/session/two-factor/off": "signedOut in in in in in in - signedOut",
  "POST /api/session/two-factor/codes": "signedOut in in in in in in - signedOut",
  "GET /api/sessions": "signedOut in in in in in in - signedOut",
  "DELETE /api/sessions": "signedOut in in in in in in - signedOut",
  "DELETE /api/sessions/:id": "signedOut unknown unknown unknown unknown unknown unknown - signedOut",
  "PUT /api/session/minecraftName": "signedOut forbidden forbidden forbidden in in in - signedOut",
  "GET /api/accounts": "signedOut forbidden forbidden forbidden in in in - signedOut",
  "POST /api/accounts": "signedOut forbidden forbidden forbidden in in in - signedOut",
  "PATCH /api/accounts/:id": "signedOut forbidden forbidden forbidden unknown unknown unknown - signedOut",
  "DELETE /api/accounts/:id": "signedOut forbidden forbidden forbidden unknown unknown unknown - signedOut",
  "DELETE /api/accounts/:id/two-factor": "signedOut forbidden forbidden forbidden unknown unknown unknown - signedOut",
  "POST /api/owner": "signedOut forbidden forbidden forbidden forbidden forbidden in - signedOut",
  "POST /api/owners": "signedOut forbidden forbidden forbidden forbidden forbidden in - signedOut",
  "POST /api/owners/take": "signedOut forbidden forbidden forbidden forbidden forbidden in - signedOut",
  "POST /api/owners/giveUp": "signedOut forbidden forbidden forbidden forbidden in forbidden - signedOut",
  "GET /api/servers/:server/settings": "signedOut forbidden forbidden in in in in - signedOut",
  "PATCH /api/servers/:server/settings": "signedOut forbidden forbidden in in in in - signedOut",
  "POST /api/servers/:server/start": "signedOut forbidden forbidden in in in in - signedOut",
  "POST /api/servers/:server/stop": "signedOut forbidden forbidden in in in in - signedOut",
  "POST /api/servers/:server/restart": "signedOut forbidden forbidden in in in in - signedOut",
  "PUT /api/servers/:server/restartAfterCrash": "signedOut forbidden forbidden in in in in - signedOut",
  "PUT /api/servers/:id/stopOnLowDisk": "signedOut forbidden forbidden forbidden in in in - signedOut",
  "GET /api/calls": "signedOut forbidden forbidden forbidden in in in - signedOut",
  "PATCH /api/calls": "signedOut forbidden forbidden forbidden in in in - signedOut",
  "POST /api/disk/count": "signedOut forbidden forbidden forbidden in in in - signedOut",
  "GET /api/faces/:name": "unknown unknown unknown unknown unknown unknown unknown - unknown",
  "POST /api/servers/:server/command": "signedOut forbidden forbidden in in in in - signedOut",
  "POST /api/servers/:server/commands": "signedOut forbidden forbidden in in in in - signedOut",
  "DELETE /api/servers/:server/commands/:command": "signedOut forbidden forbidden in in in in - signedOut",
  "DELETE /api/servers/:server/backups/:backup": "signedOut forbidden forbidden in in in in - signedOut",
  "POST /api/servers/:server/backups/:backup/download": "signedOut forbidden forbidden unknown unknown unknown unknown - signedOut",
  "GET /api/backups/:token": "unknown unknown unknown unknown unknown unknown unknown - unknown",
  "PUT /api/servers/:server/whitelist/:player": "signedOut forbidden in in in in in - signedOut",
  "DELETE /api/servers/:server/whitelist/:player": "signedOut forbidden in in in in in - signedOut",
  "POST /api/servers/:server/requests/:request": "signedOut in in in in in in - signedOut",
  "PUT /api/servers/:server/bans/:player": "signedOut forbidden in in in in in - signedOut",
  "DELETE /api/servers/:server/bans/:player": "signedOut forbidden in in in in in - signedOut",
  "DELETE /api/servers/:server/operators/:player": "signedOut forbidden forbidden in in in in - signedOut",
  "GET /api/servers/:server/maintenance": "signedOut forbidden forbidden in in in in - signedOut",
  "PUT /api/servers/:server/maintenance": "signedOut forbidden forbidden in in in in - signedOut",
  "DELETE /api/servers/:server/maintenance": "signedOut forbidden forbidden in in in in - signedOut",
  "POST /api/servers/:server/players/:player/kick": "signedOut forbidden in in in in in - signedOut",
  "GET /api/servers/:server/players/:player": "signedOut in in in in in in - signedOut",
  "GET /api/servers/:server/playHours": "signedOut forbidden in in in in in - signedOut",
  "GET /api/discord": "signedOut forbidden forbidden in in in in - signedOut",
  "PUT /api/discord/token": "signedOut forbidden forbidden forbidden forbidden forbidden in - signedOut",
  "DELETE /api/discord/token": "signedOut forbidden forbidden forbidden forbidden forbidden unknown - signedOut",
  "POST /api/servers": "signedOut forbidden forbidden forbidden in in in - signedOut",
  "DELETE /api/servers/:id": "signedOut forbidden forbidden forbidden unknown unknown unknown - signedOut",
  "GET /api/setup": "forbidden forbidden forbidden forbidden forbidden forbidden forbidden - in",
  "POST /api/setup": "forbidden forbidden forbidden forbidden forbidden forbidden forbidden - forbidden",
  "POST /api/setup/code": "forbidden forbidden forbidden forbidden forbidden forbidden forbidden - in",
  "GET /api/setup/info": "signedOut forbidden forbidden in in in in - forbidden",
  "GET /api/events": "in in in in in in in - in",
  "GET /api/join/:token": "in in in in in in in - in",
  "POST /api/join/:token": "in in in in in in in - in",
  "GET /api/join/answer/:token": "in in in in in in in - in",
  "POST /api/servers/:server/links": "signedOut forbidden in in in in in - signedOut",
  "DELETE /api/servers/:server/links/:link": "signedOut forbidden in in in in in - signedOut",
  "GET /api/activity": "signedOut forbidden forbidden forbidden in in in - signedOut",
  "GET /*": existsSync(BUILT) ? "in in in in in in in - in" : "unknown unknown unknown unknown unknown unknown unknown - unknown",
  "GET /api": "unknown unknown unknown unknown unknown unknown unknown - unknown",
  "GET /api/*": "unknown unknown unknown unknown unknown unknown unknown - unknown",
};
/** Admin of one server and helper of another. */
const addNora = ({ fill }: Awaited<ReturnType<typeof filledApp>>) => fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
/** An owner who is not the main one. */
const addCora = ({ fill }: Awaited<ReturnType<typeof filledApp>>) => fill.account("cora", { coOwner: true });
const REFUSED = ["signedOut", "forbidden", "unknown", "mustChangePassword"];
// What stays open while the password is one that someone else set. No new route belongs here unless it is public.
const OPEN = ["GET /api/health", "GET /api/events", "GET /api/session", "POST /api/session", "POST /api/session/code", "DELETE /api/session", "POST /api/session/password", "GET /api/faces/:name", "GET /api/join/:token", "POST /api/join/:token", "GET /api/join/answer/:token", "GET /api/backups/:token", "GET /*", "GET /api", "GET /api/*"];

/** A second for each look at it, so these many sign ins are never too many a minute. */
const slow = () => {
  let now = 0;
  return () => (now += 1000);
};

test("every route lets in exactly who its line says", async () => {
  const all = await filledApp({ steady: slow() });
  const { app, open } = all;
  await addNora(all);
  await addCora(all);
  const fresh = browser(buildApp(testParts({ limits: openLimits().limits })));
  const routes = routesOf(app);
  expect(routes.length).toBeGreaterThanOrEqual(6);
  for (const [method, url] of routes) {
    const answers: string[] = [];
    for (const who of ["", "jonas", "mira", "nora", "adam", "cora", "olivia"]) {
      const page = open();
      if (who) await page.signIn(who);
      answers.push(await answerOf(page, method, url));
    }
    answers.push("-", await answerOf(fresh, method, url));
    expect([`${method} ${url}`, answers.join(" ")]).toEqual([`${method} ${url}`, LINES[`${method} ${url}`]]);
  }
});

test("the list of routes misses none", () => {
  const app = buildApp(testParts());
  const before = routesOf(app).map(String);
  const added = ["GET,/api/things", "GET,/api/things/:id", "DELETE,/api/things/:id", "PATCH,/api/servers/:server/players/:name", "POST,/api/servers/:server/players/:name/note", "GET,/map/:id/*"];
  for (const line of added) {
    const [method, url] = line.split(",");
    app.route({ method, url, config: { access: url.includes(":server") ? { right: "manage" } : "public" }, handler: () => "in" });
  }
  expect(routesOf(app).map(String).sort()).toEqual([...before, ...added].sort());
  // One for a single Host is printed in another form, it must not be missing without a word.
  app.get("/api/inside", { config: { access: "public" }, constraints: { host: "example.org" } }, () => "in");
  expect(() => routesOf(app)).toThrow("Cannot read the route");
});

/** Method and address of all routes, from the tree that Fastify prints. Each step is four characters deeper. */
function routesOf(app: ReturnType<typeof buildApp>) {
  const above: string[] = [];
  return app.printRoutes().trimEnd().split("\n").flatMap((line): [string, string][] => {
    const [, indent, part, methods] = /^([│ ]*[├└]── )(\S*)(?: \((.*)\))?$/.exec(line) ?? [];
    if (!indent) throw new Error(`Cannot read the route ${line}`);
    above.length = indent.length / 4 - 1;
    above.push(part);
    // Two routes with another name at the same place are printed as :id|:server.
    const names = above.reduce<string[]>((all, part) => all.flatMap((url) => part.split("|").map((name, i) => url + (i ? part.slice(0, part.indexOf(":")) : "") + name)), [""]);
    return (methods?.split(", ") ?? []).filter((method) => method !== "HEAD").flatMap((method) => names.filter((url) => names.length === 1 || Object.keys(app.findRoute({ method, url })?.params ?? {}).join() === url.match(/(?<=:)\w+/g)?.join()).map((url): [string, string] => [method, url]));
  });
}

async function answerOf(page: ReturnType<typeof browser>, method: string, url: string) {
  // It has no end.
  if (url === "/api/events") return (await page.listen()).answer.statusCode === 200 ? "in" : "refused";
  const path = url.replace(":server", "survival").replace(/:\w+/g, "x").replace("*", "x");
  const { statusCode, body } = await page.send(method as "GET", path, method === "POST" || method === "PATCH" ? {} : undefined);
  const code = statusCode >= 400 && body ? JSON.parse(body).error : "";
  return REFUSED.includes(code) ? code : "in";
}

/** The filled app with one more route per access. */
async function withRoutes() {
  const all = await filledApp({ steady: slow() });
  await addNora(all);
  await addCora(all);
  for (const access of ["account", "manager", "admin", "owner", "coOwner", "setup", "setupOpen"] as const) all.app.get(`/api/try/${access}`, { config: { access } }, () => "in");
  for (const right of ["answer", "players", "manage"] as const) all.app.get(`/api/try/:server/${right}`, { config: { access: { right } } }, () => "in");
  return all;
}
const answers = async (page: ReturnType<typeof browser>, urls: string[]) =>
  Promise.all(
    urls.map(async (url) => {
      const { statusCode, body } = await page.send("GET", url);
      return statusCode === 200 ? "in" : body.replace(/^{"error":"(\w+)"}$/, "$1");
    }),
  );

test("each access lets in who it names", async () => {
  const { open } = await withRoutes();
  const urls = ["try/account", "try/manager", "try/admin", "try/owner", "try/coOwner", "try/setup", "try/setupOpen", "setup/info", "try/survival/answer", "try/survival/players", "try/survival/manage", "try/creative/answer", "try/creative/players", "try/creative/manage"].map((url) => `/api/${url}`);
  const table = {
    "": "signedOut signedOut signedOut signedOut signedOut forbidden forbidden signedOut signedOut signedOut signedOut signedOut signedOut signedOut",
    jonas: "in forbidden forbidden forbidden forbidden forbidden forbidden forbidden in forbidden forbidden unknown unknown unknown",
    mira: "in forbidden forbidden forbidden forbidden forbidden forbidden forbidden in in forbidden unknown unknown unknown",
    nora: "in in forbidden forbidden forbidden forbidden forbidden in in in in in forbidden forbidden",
    adam: "in in in forbidden forbidden forbidden forbidden in in in in in in in",
    cora: "in in in forbidden in forbidden forbidden in in in in in in in",
    olivia: "in in in in forbidden forbidden forbidden in in in in in in in",
  };
  for (const [who, line] of Object.entries(table)) {
    const page = open();
    if (who) await page.signIn(who);
    expect([who, (await answers(page, urls)).join(" ")]).toEqual([who, line]);
  }
});

test("with a password that someone else set only the public routes and the change of it are open", async () => {
  const { app, parts, open } = await withRoutes();
  parts.db.exec("UPDATE accounts SET ownPassword = 0");
  const routes = routesOf(app).map(([method, url]) => [method, url, `${method} ${url}`]);
  expect(routes.map(([, , route]) => route)).toEqual(expect.arrayContaining(OPEN));
  for (const [method, url, route] of routes) {
    const answers: string[] = [];
    for (const who of ["jonas", "mira", "nora", "adam", "cora", "olivia"]) {
      const page = open();
      await page.signIn(who);
      answers.push(await answerOf(page, method, url));
    }
    const expected = OPEN.includes(route) ? LINES[route].split(" ").slice(1, 7) : Array(6).fill("mustChangePassword");
    expect([route, ...answers]).toEqual([route, ...expected]);
  }
});

test("that answer tells nothing about rights, servers or the setup, and only a session gets it", async () => {
  const { parts, open } = await withRoutes();
  const page = open();
  await page.signIn("jonas");
  parts.db.exec("UPDATE accounts SET ownPassword = 0");
  const urls = ["account", "admin", "owner", "setup", "setupOpen", ...["survival", "creative", "old", "invented", "__proto__", "%00"].flatMap((server) => [`${server}/answer`, `${server}/manage`])].map((url) => `/api/try/${url}`).concat("/api/setup/info");
  const told = async () => new Set(await Promise.all(urls.map(async (url) => {
    const { statusCode, body, headers } = await page.send("GET", url);
    return JSON.stringify([statusCode, body, { ...headers, date: "" }]);
  })));
  const first = await told();
  expect([...first]).toEqual([expect.stringContaining('[403,"{\\"error\\":\\"mustChangePassword\\"}"')]);
  parts.db.exec("DELETE FROM owner");
  expect(await told()).toEqual(first);
  // Not even whether a body would do.
  expect(await page.call("POST", "/api/session/confirm", { wrong: 1 })).toEqual([403, { error: "mustChangePassword" }]);
  parts.db.exec("DELETE FROM sessions");
  expect(await answers(page, ["/api/try/account", "/api/try/admin", "/api/try/survival/answer", "/api/events"])).toEqual(["signedOut", "signedOut", "signedOut", "in"]);
});

test("before the setup is done only its open step is there, the others need the code", async () => {
  const app = buildApp(testParts());
  for (const access of ["setup", "setupOpen", "account", "admin"] as const) app.get(`/${access}`, { config: { access } }, () => "in");
  expect(await answers(browser(app), ["/setup", "/setupOpen", "/api/setup/info", "/account", "/admin"])).toEqual(["forbidden", "in", "forbidden", "signedOut", "signedOut"]);
});

test("a server without a role, a removed and an invented one answer the same byte for byte", async () => {
  const { open } = await withRoutes();
  const bytes = async (who: string, server: string) => {
    const page = open();
    await page.signIn(who);
    const { statusCode, body, headers } = await page.send("GET", `/api/try/${server}/manage`);
    return JSON.stringify([statusCode, body, { ...headers, date: "" }]);
  };
  const helper = await Promise.all(["creative", "old", "invented", "__proto__", "constructor", "'--"].map((server) => bytes("jonas", server)));
  expect(new Set(helper).size).toBe(1);
  expect(helper[0]).toContain('[404,"{\\"error\\":\\"unknown\\"}"');
  expect(new Set([...(await Promise.all(["old", "invented", "%00"].map((server) => bytes("adam", server)))), helper[0]]).size).toBe(1);
  expect(await bytes("adam", "creative")).toContain("200");
});

test("a role that is left of a removed server counts for nothing", async () => {
  const { parts, ids, open } = await withRoutes();
  const page = open();
  await page.signIn("jonas");
  parts.db.exec("UPDATE servers SET removedAt = 1 WHERE id = 'survival'");
  expect(await answers(page, ["/api/try/survival/answer"])).toEqual(["unknown"]);
  expect((await page.send("GET", "/api/session")).json().account).toEqual({ id: ids.jonas, name: "jonas", admin: false, ownPassword: true, servers: {} });
});

test("a route without a right access stops the start, wherever it was added", async () => {
  const wrong: [string, unknown][] = [
    ["/a", undefined],
    ["/a", {}],
    ["/a", { access: "everyone" }],
    ["/a", { access: "constructor" }],
    ["/a", { access: ["public"] }],
    ["/:server/a", { access: { right: "all" } }],
    ["/:server/a", { access: "admin" }],
    ["/:other/a", { access: { right: "manage" } }],
    ["/other", { access: "stream" }],
    ["/other", { access: "setupOrManager" }],
    ["/other", { access: "account", givenPassword: true }],
    ["/other", { access: "public", givenPassword: false }],
    ["/api/session/password", { access: "account", givenPassword: "yes" }],
  ];
  for (const [url, config] of wrong) {
    const options = { config: config as { access: RouteAccess } };
    expect(() => buildApp(testParts()).get(url, options, () => "in"), JSON.stringify([url, config])).toThrow("The route");
    // One of a plugin shows once all are loaded.
    const app = buildApp(testParts());
    app.register(async (plugin) => void plugin.get(url, options, () => "in"));
    await expect(app.ready(), url).rejects.toThrow("The route");
  }
});

test("a route that was there before the gate stops the start", async () => {
  const { default: Fastify } = await import("fastify");
  const { gate } = await import("./gate.ts");
  const app = Fastify();
  app.get("/early", () => "in");
  expect(() => gate(app, testParts())).toThrow("before the gate");
});

test("what a change asks again is true now, not when the request came", async () => {
  const { app, parts, ids, open } = await filledApp();
  let meanwhile = () => {};
  app.get("/api/wrong", { config: { access: "public" } }, (request) => askAgain(parts, request));
  app.post("/api/try", { config: { access: "admin" } }, async (request) => {
    meanwhile();
    return parts.sessions.change(() => askAgain(parts, request, { confirmed: true }).account.name);
  });
  const attempt = async (during: () => void) => {
    const page = open();
    await page.signIn("adam");
    meanwhile = during;
    const { statusCode, body } = await page.send("POST", "/api/try", {});
    return [statusCode, body];
  };
  const sql = (text: string) => () => void parts.db.prepare(text).run(ids.adam);
  expect(await attempt(() => {})).toEqual([200, "adam"]);
  expect(await attempt(sql("UPDATE sessions SET confirmedAt = confirmedAt - 600000 WHERE account = ?"))).toEqual([403, '{"error":"confirm"}']);
  expect(await attempt(sql("DELETE FROM sessions WHERE account = ?"))).toEqual([401, '{"error":"signedOut"}']);
  expect(await attempt(sql("UPDATE accounts SET admin = 0 WHERE id = ?"))).toEqual([403, '{"error":"forbidden"}']);
  parts.db.prepare("UPDATE accounts SET admin = 1").run();
  // Before the right, as in the gate.
  expect(await attempt(sql("UPDATE accounts SET ownPassword = 0, admin = 0 WHERE id = ?"))).toEqual([403, '{"error":"mustChangePassword"}']);
  parts.db.prepare("UPDATE accounts SET ownPassword = 1, admin = 1").run();
  expect(await attempt(sql("DELETE FROM accounts WHERE id = ?"))).toEqual([401, '{"error":"signedOut"}']);
  // Outside a change it would be old when something is written.
  expect((await open().send("GET", "/api/wrong")).statusCode).toBe(500);
});

test("an admin of a server who loses that role during a slow hash writes nothing there", async () => {
  const all = await filledApp();
  const { app, parts, open } = all;
  const nora = await addNora(all);
  let meanwhile = () => {};
  const written: string[] = [];
  app.post("/api/try/:server", { config: { access: { right: "manage" } } }, async (request) => {
    await parts.passwords.hash("another-fine-horse", "known");
    meanwhile();
    return parts.sessions.change(() => void written.push(askAgain(parts, request).account.name));
  });
  const page = open();
  await page.signIn("nora");
  const attempt = async (role: string | null) => {
    parts.db.prepare("INSERT OR REPLACE INTO roles VALUES (?, 'survival', 'admin')").run(nora);
    meanwhile = () => void (role ? parts.db.prepare("UPDATE roles SET role = ? WHERE account = ? AND server = 'survival'").run(role, nora) : parts.db.prepare("DELETE FROM roles WHERE account = ? AND server = 'survival'").run(nora));
    const { statusCode, body } = await page.send("POST", "/api/try/survival", {});
    return [statusCode, body];
  };
  expect([(await attempt("admin"))[0], written]).toEqual([200, ["nora"]]);
  expect([await attempt("moderator"), await attempt("helper"), await attempt(null), written]).toEqual([[403, '{"error":"forbidden"}'], [403, '{"error":"forbidden"}'], [404, '{"error":"unknown"}'], ["nora"]]);
});

test("no route gives the token of the bot back, not to the main owner either", async () => {
  const all = await filledApp();
  await addCora(all);
  const { app, parts, open } = all;
  const token = "never-to-be.read.again";
  parts.sessions.change(() => parts.bot.setToken(token));
  const read = routesOf(app).filter(([method]) => method === "GET");
  for (const who of ["olivia", "cora", "adam"]) {
    const page = open();
    await page.signIn(who);
    for (const [, url] of read) {
      const text = url === "/api/events" ? (await page.listen()).text() : (await page.send("GET", url.replace(/:\w+|\*/g, "x"))).body;
      expect(text, url).not.toMatch(/never-to-be|botToken/);
    }
  }
  parts.live.close();
});

test("a stranger who asks too often has to wait, and nobody who is signed in from the same address does", async () => {
  let now = 0;
  const { app, open } = await filledApp({ steady: () => now });
  const mira = open();
  // Counts too.
  await mira.signIn("mira");
  const stranger = open();
  const asked: [method: "GET" | "POST", url: string][] = [["GET", "/api/session"], ["GET", "/api/accounts"], ["GET", "/api/nowhere"], ["POST", "/api/session"]];
  for (let i = 1; i < STRANGER_CALLS; i++) expect((await stranger.send(...asked[i % asked.length], asked[i % asked.length][0] === "POST" ? {} : undefined)).statusCode).not.toBe(429);
  now = 1000;
  const cookies = new Map([["specula", "a".repeat(43)]]);
  for (const page of [stranger, browser(app, cookies)]) for (const [method, url] of asked) expect([url, await page.call(method, url, method === "POST" ? {} : undefined)]).toEqual([url, [429, { error: "wait", waitFor: 59_000 }]]);
  const { statusCode, headers } = await app.inject({ url: "/api/events", headers: { host: "localhost:8080" } });
  expect([statusCode, headers["cache-control"], headers["x-robots-tag"]]).toEqual([429, "no-store", "noindex"]);
  // The app itself still loads, with or without a build, and Docker can ask.
  for (const url of ["/", "/login", "/join/x", "/assets/x.js", "/api/health"]) expect([200, 404]).toContain((await stranger.send("GET", url)).statusCode);
  for (let i = 0; i < 2 * STRANGER_CALLS; i++) expect((await mira.send("GET", "/api/session")).statusCode).toBe(200);
  expect((await app.inject({ url: "/api/session", remoteAddress: "192.0.2.7", headers: { host: "localhost:8080" } })).statusCode).toBe(200);
  now = 60_000;
  expect((await stranger.send("GET", "/api/session")).statusCode).toBe(200);
});
