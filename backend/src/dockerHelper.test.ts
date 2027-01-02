import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { expect, onTestFinished, test } from "vitest";
import { createHelper } from "./docker/helper.ts";
import { fakeDocker, frame, testSocket } from "./docker/testDocker.ts";
import { buildTemplate, type Wanted } from "./docker/template.ts";
import { DockerError, openDockerHelper } from "./dockerHelper.ts";

const wanted: Wanted = { id: "survival", type: "Paper", version: "1.21.11", loader: "133", installer: null, map: true, memory: 4, cpu: null, port: 25570 };
const problem = (work: Promise<unknown>) =>
  work.then(
    () => "fine",
    (error: unknown) => {
      expect(error).toBeInstanceOf(DockerError);
      const { problem, field } = error as DockerError;
      return field ? `${problem} ${field}` : problem;
    },
  );

/** Something else than our helper at the other end. */
async function other(answer: (res: ServerResponse) => unknown, limits?: Parameters<typeof openDockerHelper>[1]) {
  const socket = testSocket();
  const server = createServer((req, res) => void req.resume().on("end", () => answer(res)));
  server.listen(socket.path);
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    socket.remove();
  });
  return openDockerHelper(socket.path, limits);
}

test("a missing helper is one clear error for every call", async () => {
  const { path, remove } = testSocket();
  onTestFinished(remove);
  const helper = openDockerHelper(path);
  const calls = [helper.create(wanted), helper.start("a"), helper.stop("a"), helper.remove("a"), helper.join("a"), helper.state("a"), helper.stats("a"), helper.list(), helper.logs("a", { tail: 1 }, false)];
  expect(await Promise.all(calls.map(problem))).toEqual(calls.map(() => "noHelper"));
});

test("with the real helper: its answers, its codes and the log", async () => {
  const { container } = buildTemplate(wanted, { project: "specula", timeZone: "UTC" });
  const box = { Id: "a".repeat(64), Name: "/specula-mc-survival", Config: container, HostConfig: container.HostConfig, State: { Running: true, StartedAt: "2026-12-28T10:00:00Z", ExitCode: 0 }, NetworkSettings: { Networks: { "specula-mc-survival": { IPAddress: "192.0.2.2" } } } };
  const fake = await fakeDocker(({ path }, res) => {
    if (path === "/version") return [200, { Version: "29.10.1" }];
    if (path === "/containers/json") return [200, [{ Names: [box.Name], Labels: container.Labels, State: "running" }]];
    if (path === "/containers/specula-mc-survival/json") return [200, box];
    if (path.endsWith("/stop")) return [204];
    if (path.endsWith("/stats")) return [200, { memory_stats: { usage: 5, limit: 9 }, cpu_stats: {}, precpu_stats: {}, x: 1 }];
    if (path.endsWith("/logs")) {
      res.writeHead(200);
      res.end(frame("hello\n"));
      return;
    }
    return [404, { message: "no" }];
  });
  const socket = testSocket();
  const { server } = createHelper({ project: "specula", timeZone: "UTC", ports: { from: 25565, to: 25599 }, socket: socket.path, dockerSocket: fake.path }, () => {});
  server.listen(socket.path);
  await once(server, "listening");
  onTestFinished(async () => {
    await new Promise((resolve) => server.close(resolve));
    socket.remove();
    await fake.close();
  });
  const helper = openDockerHelper(socket.path);
  expect(await helper.state("survival")).toEqual({ running: true, since: Date.parse("2026-12-28T10:00:00Z"), exitCode: null, outOfMemory: false, address: "192.0.2.2", template: container.Labels["specula.template"], outdated: false, wanted });
  expect(await helper.state("creative")).toBeNull();
  expect(await helper.list()).toEqual({ servers: [{ id: "survival", running: true }], docker: { version: "29.10.1", old: false }, images: expect.any(Array) });
  // Without numbers for the cpu they count as broken.
  expect(await problem(helper.stats("survival"))).toBe("failed");
  expect(await helper.stop("survival")).toBeUndefined();
  expect(await problem(helper.create(wanted))).toBe("exists");
  expect(await problem(helper.create({ ...wanted, memory: 1 }))).toBe("refused memory");
  // Only the fields it knows go out.
  expect(await problem(helper.create({ ...wanted, id: "x/y", Image: "a" } as Wanted))).toBe("refused id");
  expect(await problem(helper.remove("survival"))).toBe("runs");
  expect(await problem(helper.start("creative"))).toBe("missing");
  let text = "";
  for await (const part of await helper.logs("survival", { tail: 5 }, false)) text += part;
  expect(text).toBe("hello\n");
  expect(await problem(helper.logs("creative", { since: 5 }, true))).toBe("missing");
});

test("an answer that makes no sense is not believed", async () => {
  const json = (status: number, body: unknown) => (res: ServerResponse) => res.writeHead(status).end(typeof body === "string" ? body : JSON.stringify(body));
  const state = { running: true, since: 1, exitCode: null, outOfMemory: false, address: "192.0.2.2", template: "a", outdated: false, wanted: null };
  expect(await (await other(json(200, state))).state("a")).toEqual(state);
  for (const wrong of [{ running: "yes" }, { since: "x" }, { exitCode: -1 }, { address: "example.org" }, { address: 1 }, { template: {} }, { wanted: {} }, { wanted: { ...wanted, id: "../x" } }]) expect(await problem((await other(json(200, { ...state, ...wrong }))).state("a")), JSON.stringify(wrong)).toBe("answer");
  expect(await problem((await other(json(200, "{"))).start("a"))).toBe("answer");
  expect(await problem((await other(json(200, []))).start("a"))).toBe("answer");
  for (const wrong of [{ servers: [{ id: "A", running: true }] }, { images: undefined }, { images: ["21"] }]) expect(await problem((await other(json(200, { servers: [], docker: { version: "1", old: false }, images: [21], ...wrong }))).list()), JSON.stringify(wrong)).toBe("answer");
  expect(await problem((await other(json(200, { memory: { used: 1 }, cpu: 1 }))).stats("a"))).toBe("answer");
  for (const body of ["rubbish", {}, { problem: "constructor" }, { problem: 1 }]) expect(await problem((await other(json(500, body))).start("a"))).toBe("answer");
  // Fine but for its size.
  const list = JSON.stringify({ servers: [], docker: { version: "29.10.1", old: false }, images: [] });
  expect(await problem((await other(json(200, list))).list())).toBe("fine");
  expect(await problem((await other(json(200, list + " ".repeat(2 * 1024 * 1024)))).list())).toBe("answer");
  expect(await problem((await other((res) => res.socket!.write("HTTP/1.1 101 x\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n"))).list())).toBe("noHelper");
});

test("one that dies in the middle, also in the middle of a log", async () => {
  const half = await other((res) => (res.writeHead(200, { "content-length": "99" }), res.write("{", () => res.destroy())));
  expect(await problem(half.list())).toBe("noHelper");
  const log = await half.logs("a", { tail: 1 }, false);
  await expect((async () => { for await (const _ of log); })()).rejects.toThrow();
});

test("one that never answers, or never ends its answer, is late", async () => {
  const limits = { look: 150, stats: 150, change: 150, create: 150 };
  for (const answer of [() => {}, (res: ServerResponse) => res.writeHead(200).write("{")]) {
    const slow = await other(answer, limits);
    expect(await Promise.all([slow.list(), slow.start("a"), slow.create(wanted)].map(problem))).toEqual(["late", "late", "late"]);
  }
  expect(await problem((await other(() => {}, limits)).logs("a", { tail: 1 }, true))).toBe("late");
  // A measuring has its own end, a short one.
  expect(await problem((await other(() => {}, { look: 60_000, stats: 100, change: 60_000, create: 60_000 })).stats("a"))).toBe("late");
  // Once a log began it may go on for as long as it is read.
  let end = () => {};
  const log = await (await other((res) => (res.writeHead(200).write("a"), (end = () => res.end("b"))), limits)).logs("a", { tail: 1 }, true);
  setTimeout(() => end(), 400);
  let text = "";
  for await (const part of log) text += part;
  expect(text).toBe("ab");
});
