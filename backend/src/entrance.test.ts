import { once } from "node:events";
import { createServer, request, type RequestListener } from "node:http";
import type { AddressInfo, Server } from "node:net";
import { expect, onTestFinished, test } from "vitest";
import { createEntrance } from "./entrance.ts";

async function open(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => void server.close());
  return (server.address() as AddressInfo).port;
}
/** An entrance before a backend that answers so. */
async function entrance(answer: RequestListener, from = "127.0.0.1") {
  const backend = createServer(answer);
  onTestFinished(() => backend.closeAllConnections());
  let reached = 0;
  backend.on("connection", () => reached++);
  const port = await open(createEntrance({ from, to: { host: "127.0.0.1", port: await open(backend) } }));
  return { port, url: `http://127.0.0.1:${port}/`, reached: () => reached };
}

test("a call goes through whole, both ways, with the Host it came with", async () => {
  const { url } = await entrance((req, res) => {
    res.setHeader("x-host", req.headers.host!);
    // Then the end of the line comes right behind the last bytes.
    res.setHeader("connection", "close");
    req.pipe(res);
  });
  const body = Buffer.alloc(3_000_000, "specula");
  const answer = await fetch(url, { method: "POST", body });
  expect(answer.headers.get("x-host")).toBe(new URL(url).host);
  expect(Buffer.from(await answer.arrayBuffer()).equals(body)).toBe(true);
});

test("only the one address comes in, the backend hears nothing of the others", async () => {
  const { url, reached } = await entrance((_, res) => res.end(), "192.0.2.1");
  await expect(fetch(url)).rejects.toThrow();
  expect(reached()).toBe(0);
});

test("a stream arrives as it comes, and ends at the backend when the page is gone", async () => {
  let gone: Promise<unknown> | undefined;
  const { url } = await entrance((_, res) => {
    gone = once(res, "close");
    res.write("first");
  });
  const call = request(url).end();
  const [answer] = await once(call, "response");
  expect(String((await once(answer, "data"))[0])).toBe("first");
  call.on("error", () => {});
  call.destroy();
  await gone;
});

test("a backend that is gone from the network holds nobody up", async () => {
  // Reserved for documentation, so nothing answers there.
  const url = `http://127.0.0.1:${await open(createEntrance({ from: "127.0.0.1", to: { host: "192.0.2.1", port: 8080 } }, 200))}/`;
  const asked = performance.now();
  await expect(fetch(url)).rejects.toThrow();
  expect(performance.now() - asked).toBeLessThan(2000);
});

test("without a backend the call fails at once, and the next one gets through again", async () => {
  const later = createServer((_, res) => res.end("back"));
  const port = await open(later);
  later.close();
  await once(later, "close");
  const url = `http://127.0.0.1:${await open(createEntrance({ from: "127.0.0.1", to: { host: "127.0.0.1", port } }))}/`;
  await expect(fetch(url)).rejects.toThrow();
  later.listen(port, "127.0.0.1");
  await once(later, "listening");
  expect(await (await fetch(url)).text()).toBe("back");
  later.closeAllConnections();
});
