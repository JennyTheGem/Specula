import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { inspect } from "node:util";
import { gzipSync } from "node:zlib";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { createOutside, MOST, type OutsideError } from "./outside.ts";

const HOST = "https://api.minecraftservices.com";

/** A real server in the place of the other host, and what it was asked. */
async function other(answer: (request: IncomingMessage, response: ServerResponse) => void) {
  const asked: IncomingMessage[] = [];
  const server = createServer((request, response) => {
    asked.push(request);
    response.setHeader("content-type", "application/json");
    answer(request, response);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const here = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const outside = createOutside((url, options) => fetch(String(url).replace(HOST, here), options));
  return { asked, here, atMost: (most: number) => outside(HOST, "application/json", most).then(String, (error: OutsideError) => error.problem), get: (path = "/") => outside(HOST + path, "application/json").then((body) => body && String(body), (error: OutsideError) => error.problem) };
}
afterEach(() => void vi.useRealTimers());

test("only https to a host of the list goes out, whatever the address looks like", async () => {
  const called: string[] = [];
  const outside = createOutside(async (url) => (called.push(String(url)), Response.json(1)));
  const wrong = ["http://api.minecraftservices.com/", "https://example.org/", "https://api.minecraftservices.com.example.org/", `${HOST}@example.org/`, HOST.replace("//", "//name:word@"), HOST.replace("//", "//name@"), "https://api.minecraftservices.com:8443/", "https://api.minecraftservices.com./", "https://example.org/https://api.minecraftservices.com/", "//api.minecraftservices.com/", "file:///etc/hosts", "https://127.0.0.1/", "__proto__", ""];
  for (const address of wrong) await expect(outside(address, "application/json"), address).rejects.toMatchObject({ problem: "notAllowed" });
  expect(called).toEqual([]);
  expect(String(await outside(`${HOST}/a`, "application/json"))).toBe("1");
  expect(called).toEqual([`${HOST}/a`]);
});

test("the other host learns nothing about this install, and its cookies are not kept", async () => {
  const { asked, get } = await other((_, response) => response.setHeader("set-cookie", "a=b; Path=/").end("{}"));
  expect([await get("/x"), await get("/x")]).toEqual(["{}", "{}"]);
  for (const { method, headers } of asked) {
    expect([method, headers["user-agent"]]).toEqual(["GET", "Specula"]);
    expect(Object.keys(headers).sort()).toEqual(["accept", "accept-encoding", "accept-language", "connection", "host", "sec-fetch-mode", "user-agent"]);
  }
  expect(asked).toHaveLength(2);
});

test("a redirect is not followed, also to the same host", async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const { asked, here, get } = await other(({ url }, response) => (url === "/" ? response.writeHead(status, { location: `${here}/next` }).end() : response.end("next")));
    expect([status, await get(), asked.map(({ url }) => url)]).toEqual([status, "refused", ["/"]]);
  }
});

test("only 404 and 204 mean that nothing is there, and 429 is told apart", async () => {
  const { get } = await other(({ url }, response) => void response.writeHead(Number(url!.slice(1))).end("text of the other side"));
  expect(await Promise.all(["/404", "/204", "/400", "/403", "/429", "/500", "/503"].map(get))).toEqual([null, null, "refused", "refused", "tooMany", "refused", "refused"]);
});

test("an answer of another type than asked for does not count", async () => {
  const types = { "/json": "application/json", "/with-more": "Application/JSON ; charset=utf-8", "/page": "text/html", "/longer": "application/json-seq", "/second": "text/html, application/json", "/empty": "" };
  const { get } = await other(({ url }, response) => void response.setHeader("content-type", types[url as keyof typeof types]).end("{}"));
  expect(await Promise.all(Object.keys(types).map(get))).toEqual(["{}", "{}", "refused", "refused", "refused", "refused"]);
});

test("the text of an answer that does not count is not loaded", async () => {
  for (const [status, problem] of [[404, null], [500, "refused"], [302, "refused"]] as const) {
    let close = () => {};
    const closed = new Promise<void>((done) => (close = done));
    // It never ends by itself.
    const { get } = await other((_, response) => void response.on("close", close).writeHead(status).write("more"));
    expect([status, await get()]).toEqual([status, problem]);
    await closed;
  }
});

test("it ends at 2 MB, counted after unpacking", async () => {
  const packed = (size: number) => gzipSync(Buffer.alloc(size, "a"));
  let sent = 0;
  const { get } = await other(({ url }, response) => {
    if (url === "/fits") return void response.end(Buffer.alloc(MOST, "a"));
    if (url === "/one-more") return void response.end(Buffer.alloc(MOST + 1, "a"));
    if (url === "/packed") return void response.writeHead(200, { "content-encoding": "gzip" }).end(packed(5 * MOST));
    // Without an end, and nothing says so.
    const more = () => {
      while (!response.destroyed && response.write(Buffer.alloc(65_536, "a"))) sent += 65_536;
    };
    response.on("drain", more);
    more();
  });
  expect(packed(5 * MOST).length).toBeLessThan(MOST / 20);
  expect((await get("/fits"))?.length).toBe(MOST);
  expect(await Promise.all(["/one-more", "/packed", "/endless"].map(get))).toEqual(["tooBig", "tooBig", "tooBig"]);
  expect(sent).toBeLessThan(20 * MOST);
});

test("a call can ask for less than 2 MB", async () => {
  const { atMost } = await other((_, response) => void response.end("12345"));
  expect([await atMost(5), await atMost(4)]).toEqual(["12345", "tooBig"]);
});

test("it ends after 10 seconds in all, also when bytes keep coming", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  // What goes over the wire takes real time, and vi.waitUntil would move the clock.
  const until = async (there: () => boolean) => {
    while (!there()) await new Promise((done) => setImmediate(done));
  };
  for (const url of ["/silent", "/slow"]) {
    let closed = false;
    let more = () => {};
    const { asked, get } = await other((_, response) => {
      response.on("close", () => (closed = true));
      if (url === "/slow") more = () => void response.write("more");
      more();
    });
    let answer: unknown = "none yet";
    void get(url).then((got) => (answer = got));
    await until(() => asked.length === 1);
    for (let second = 1; second < 10; second++) {
      vi.advanceTimersByTime(1000);
      more();
    }
    vi.advanceTimersByTime(999);
    let turns = 0;
    await until(() => ++turns > 100);
    expect([url, answer]).toEqual([url, "none yet"]);
    vi.advanceTimersByTime(1);
    await until(() => answer !== "none yet" && closed);
    expect([url, answer]).toEqual([url, "tooLate"]);
  }
});

test("a host that is away or hangs up in the middle is unreachable, without its inner error", async () => {
  const { get } = await other(({ url }, response) => {
    if (url === "/half") response.writeHead(200, { "content-length": 100 }).write("half", () => response.destroy());
    else response.destroy();
  });
  expect([await get("/half"), await get("/nothing")]).toEqual(["unreachable", "unreachable"]);
  const error = await createOutside(() => Promise.reject(new TypeError("getaddrinfo secret-name")))(`${HOST}/`, "application/json").catch((error: Error) => error);
  expect(inspect(error)).toContain("unreachable");
  expect(inspect(error)).not.toContain("secret-name");
});
