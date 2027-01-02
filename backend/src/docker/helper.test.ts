import { once } from "node:events";
import { request, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { expect, onTestFinished, test, vi } from "vitest";
import { createHelper } from "./helper.ts";
import { fakeDocker, frame, testSocket, type Asked } from "./testDocker.ts";
import { buildTemplate, type Wanted } from "./template.ts";

const INSTALL = { project: "specula", timeZone: "UTC" };
const PORTS = { from: 25565, to: 25599 };
const good: Wanted = { id: "survival", type: "Vanilla", version: "1.21.11", loader: null, installer: null, map: false, memory: 4, cpu: 2, port: 25570 };
const KEY = "a".repeat(64);
const NET = "b".repeat(64);
const BACKEND = "c".repeat(64);
const SECRET = "hunter2";

type Box = { Id: string; Name: string; Config: { Labels: Record<string, string>; Env: string[] }; State: Record<string, unknown>; HostConfig: object; NetworkSettings: object };
type Net = { Id: string; Name: string; Labels: Record<string, string>; Containers: Record<string, object> };

/** A small Docker: containers, networks, the image and the volume. What `on` answers comes first. */
async function start({ version = "29.10.1", image = true, volume = true, ports = PORTS, on }: { version?: string; image?: boolean; volume?: boolean; ports?: typeof PORTS; on?: (asked: Asked, res: ServerResponse) => [number, unknown?] | "taken" | undefined } = {}) {
  const boxes: Box[] = [];
  const nets: Net[] = [];
  const backend = { Id: BACKEND, Names: ["/specula-backend-1"], Labels: { "com.docker.compose.project": "specula", "com.docker.compose.service": "backend", "com.docker.compose.oneoff": "False" }, NetworkSettings: { Networks: {} as Record<string, object> } };
  const backends = [backend];
  let pulled = image;
  const fake = await fakeDocker((asked, res) => {
    const given = on?.(asked, res);
    if (given) return given === "taken" ? undefined : given;
    const { method, path, query, body } = asked;
    const parts = path.split("/").slice(1).map(decodeURIComponent);
    const what = `${method} ${parts[0]} ${parts[2] ?? ""}`.trim();
    if (path === "/version") return [200, { Version: version }];
    if (path === "/containers/json") {
      const { label } = JSON.parse(query.get("filters")!) as { label: string[] };
      if (label.some((one) => one.startsWith("com.docker"))) return [200, backends];
      return [200, boxes.map((box) => ({ Id: box.Id, Names: [box.Name], Labels: box.Config.Labels, State: box.State.Paused ? "paused" : box.State.Running ? "running" : "exited" }))];
    }
    if (path === "/containers/create") {
      const name = `/${query.get("name")}`;
      if (boxes.some((box) => box.Name === name)) return [409, { message: "Conflict" }];
      const { Labels, Env, HostConfig } = body as { Labels: Record<string, string>; Env: string[]; HostConfig: object };
      boxes.push(box({ Name: name, Config: { Labels, Env }, HostConfig, State: { Running: false, StartedAt: "0001-01-01T00:00:00Z", FinishedAt: "0001-01-01T00:00:00Z", ExitCode: 0 } }));
      return [201, { Id: KEY, Warnings: [] }];
    }
    if (path === "/networks/create") {
      const { Name, Labels } = body as Net;
      if (nets.some((net) => net.Name === Name)) return [409, { message: "network exists" }];
      nets.push({ Id: NET, Name, Labels, Containers: {} });
      return [201, { Id: NET }];
    }
    if (path === "/images/create") return (pulled = true), [200, { status: "Downloaded" }];
    if (parts[0] === "images") return pulled ? [200, {}] : [404, { message: "no such image" }];
    if (parts[0] === "volumes") return volume ? [200, { Name: parts[1] }] : [404, { message: "no such volume" }];
    const box_ = boxes.find(({ Id, Name }) => Id === parts[1] || Name === `/${parts[1]}`);
    const net = nets.find(({ Id, Name }) => Id === parts[1] || Name === parts[1]);
    if (what === "GET containers json") return box_ ? [200, box_] : [404, { message: "no such container" }];
    if (what === "GET networks") return net ? [200, net] : [404, { message: "no such network" }];
    if (what === "POST containers start") return Object.assign(box_!.State, { Running: true }), [204];
    if (what === "POST containers stop") return box_!.State.Running ? (Object.assign(box_!.State, { Running: false, FinishedAt: "2026-12-28T12:00:00Z" }), [204]) : [304];
    if (what === "DELETE containers") return boxes.splice(boxes.indexOf(box_!), 1), [204];
    if (what === "DELETE networks") return Object.keys(net!.Containers).length ? [403, { message: "has active endpoints" }] : (nets.splice(nets.indexOf(net!), 1), [204]);
    if (what === "POST networks connect") return (net!.Containers[(body as { Container: string }).Container] = {}), [200];
    if (what === "POST networks disconnect") return delete net!.Containers[(body as { Container: string }).Container], [200];
    throw new Error(`The pretend Docker does not know ${what}`);
  });
  const lines: string[] = [];
  const socket = testSocket();
  const { server, version: look } = createHelper({ ...INSTALL, ports, socket: socket.path, dockerSocket: fake.path }, (line) => lines.push(line));
  server.listen(socket.path);
  await once(server, "listening");
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    socket.remove();
    await fake.close();
    // Whatever Docker said, its text and the environment of a container never get into the log.
    expect(lines.join("\n")).not.toContain(SECRET);
    for (const line of lines) expect(line).toMatch(/^[ -~]{1,400}$/);
  });
  /** [status, answer] */
  const call = (name: string, body: unknown, method = "POST") =>
    new Promise<[number, unknown]>((resolve, reject) => {
      const req = request({ socketPath: socket.path, method, path: `/${name}`, agent: false }, async (res) => {
        let text = "";
        for await (const part of res) text += part;
        expect(text).not.toContain(SECRET);
        resolve([res.statusCode!, JSON.parse(text)]);
      });
      req.on("error", reject);
      req.end(typeof body === "string" ? body : JSON.stringify(body));
    });
  /** The log as text. broke: it did not end properly. */
  const logs = (body: object) =>
    new Promise<{ status: number; text: string; broke: boolean }>((resolve, reject) => {
      const req = request({ socketPath: socket.path, method: "POST", path: "/logs", agent: false }, async (res) => {
        let text = "";
        let broke = false;
        try {
          for await (const part of res) text += part;
        } catch {
          broke = true;
        }
        resolve({ status: res.statusCode!, text, broke });
      });
      req.on("error", reject);
      req.end(JSON.stringify({ id: "survival", tail: 100, since: null, follow: false, ...body }));
    });
  return { call, logs, fake, boxes, nets, backend, backends, lines, look, socket: socket.path };
}

const made = buildTemplate(good, INSTALL).container;
/** A container of ours that stands still, with a password in its environment. */
const box = (more: Partial<Box> = {}): Box => ({
  Id: KEY,
  Name: "/specula-mc-survival",
  Config: { Labels: made.Labels, Env: [`RCON_PASSWORD=${SECRET}`] },
  State: { Running: false, StartedAt: "2026-12-28T10:00:00Z", FinishedAt: "2026-12-28T11:00:00Z", ExitCode: 137, OOMKilled: true },
  HostConfig: made.HostConfig,
  NetworkSettings: { Networks: { "specula-mc-survival": { IPAddress: "192.0.2.2", NetworkID: NET } } },
  ...more,
});
const net = (): Net => ({ Id: NET, Name: "specula-mc-survival", Labels: { "specula.project": "specula", "specula.server": "survival" }, Containers: {} });
const LOOK = "GET /containers/specula-mc-survival/json";

test("create makes network and container exactly as the template says, and does not start it", async () => {
  const { call, fake, lines } = await start();
  expect(await call("create", good)).toEqual([200, {}]);
  const { container, network } = buildTemplate(good, INSTALL);
  expect(fake.changes().map(({ method, path, body }) => [method, path, body])).toEqual([
    ["POST", "/networks/create", network],
    ["POST", "/containers/create", container],
  ]);
  expect(fake.changes()[1].query.get("name")).toBe("specula-mc-survival");
  expect(await call("state", { id: "survival" })).toEqual([200, { running: false, since: null, exitCode: null, outOfMemory: false, address: null, template: made.Labels["specula.template"], outdated: false, wanted: good }]);
  expect(lines).toEqual(["create survival: done"]);
});

test("whatever else is in a create is refused, and nothing arrives at Docker", async () => {
  const { call, fake } = await start();
  const refused: [string, string][] = [
    ...["Privileged", "Image", "Binds", "Mounts", "Env", "HostConfig", "anything"].map((field): [string, string] => [field, JSON.stringify({ ...good, [field]: true })]),
    ["__proto__", `{"__proto__":{},${JSON.stringify(good).slice(1)}`],
    ["constructor", JSON.stringify({ ...good, constructor: {} })],
    ...["../x", "a/b", "Survival", "a".repeat(200), "", "a\0"].map((id): [string, string] => ["id", JSON.stringify({ ...good, id })]),
    ...["latest", "https://example.org/a.jar"].map((loader): [string, string] => ["loader", JSON.stringify({ ...good, type: "Fabric", loader, installer: "2.0.1" })]),
    ["port", JSON.stringify({ ...good, port: 25600 })],
    ["memory", JSON.stringify({ ...good, memory: "4" })],
    ["memory", JSON.stringify({ ...good, memory: -4 })],
    ["cpu", JSON.stringify({ ...good, cpu: undefined })],
    ["body", "{"],
    ["body", "[]"],
    ["body", " ".repeat(4096) + JSON.stringify(good)],
  ];
  for (const [field, body] of refused) expect(await call("create", body), body.slice(0, 80)).toEqual([400, { problem: "refused", field }]);
  expect(fake.asked).toEqual([]);
});

test("only the nine calls, and only with POST", async () => {
  const { call, fake } = await start();
  for (const name of ["exec", "archive", "attach", "build", "export", "commit", "kill", "restart", "update", "rename", "", "create/", "containers/json", "v1.45/version", "constructor", "../create", "state?id=survival"]) expect(await call(name, { id: "survival" }), name).toEqual([404, { problem: "unknown" }]);
  expect(await call("list", {}, "PUT")).toEqual([404, { problem: "unknown" }]);
  expect(fake.asked).toEqual([]);
});

const FOREIGN: [string, Partial<Box>][] = [
  ["not ours at all", { Config: { Labels: {}, Env: [] } }],
  ["our name, another project", { Config: { Labels: { ...made.Labels, "specula.project": "other" }, Env: [] } }],
  ["our name, another server", { Config: { Labels: { ...made.Labels, "specula.server": "creative" }, Env: [] } }],
  ["our name, no server", { Config: { Labels: { "specula.project": "specula" }, Env: [] } }],
  ["our labels, another name", { Name: "/survival" }],
];
test.each(FOREIGN)("%s: every call says it is not there and only looked", async (_, foreign) => {
  // Docker finds one by the beginning of its id too, so the name in the answer counts.
  const { call, logs, fake, nets, boxes } = await start({ on: ({ path }) => (path === "/containers/specula-mc-survival/json" ? [200, box({ ...foreign, State: { Running: true } })] : undefined) });
  boxes.push(box(foreign));
  nets.push(net());
  for (const name of ["start", "stop", "remove", "state", "stats", "join"]) expect(await call(name, { id: "survival" }), name).toEqual([404, { problem: "missing" }]);
  expect(await logs({})).toEqual({ status: 404, text: '{"problem":"missing"}', broke: false });
  expect(new Set(fake.calls())).toEqual(new Set([LOOK]));
  // The same answer as for one that never was.
  expect(await call("state", { id: "never" })).toEqual([404, { problem: "missing" }]);
  expect(await call("list", {})).toEqual([200, { servers: [], docker: { version: "29.10.1", old: false }, images: [8, 17, 21, 25] }]);
});

test("start, stop and remove go on with Docker's own id", async () => {
  const { call, fake, boxes, nets, backend } = await start();
  await call("create", good);
  expect(await call("join", { id: "survival" })).toEqual([200, {}]);
  expect(nets[0].Containers).toEqual({ [BACKEND]: {} });
  expect(await call("start", { id: "survival" })).toEqual([200, {}]);
  // It runs already, and the backend is in there already.
  backend.NetworkSettings.Networks = { x: { NetworkID: NET } };
  for (const name of ["start", "join"]) expect(await call(name, { id: "survival" })).toEqual([200, {}]);
  expect(await call("remove", { id: "survival" })).toEqual([409, { problem: "runs" }]);
  for (let i = 0; i < 2; i++) expect(await call("stop", { id: "survival" })).toEqual([200, {}]);
  expect(await call("remove", { id: "survival" })).toEqual([200, {}]);
  expect([boxes, nets]).toEqual([[], []]);
  expect(await call("remove", { id: "survival" })).toEqual([404, { problem: "missing" }]);
  expect(fake.changes().slice(2).map(({ method, path, query, body }) => [method, path, `${query}`, body])).toEqual([
    ["POST", `/networks/${NET}/connect`, "", { Container: BACKEND }],
    ["POST", `/containers/${KEY}/start`, "", undefined],
    ["POST", `/containers/${KEY}/stop`, "t=190", undefined],
    ["POST", `/containers/${KEY}/stop`, "t=190", undefined],
    ["DELETE", `/containers/${KEY}`, "v=false&force=false", undefined],
    ["POST", `/networks/${NET}/disconnect`, "", { Container: BACKEND, Force: false }],
    ["DELETE", `/networks/${NET}`, "", undefined],
  ]);
});

test("one that was made with another template is told and not started", async () => {
  const { call, boxes, nets, fake } = await start();
  nets.push(net());
  const old = buildTemplate(good, { ...INSTALL, timeZone: "Europe/Berlin" }).container;
  boxes.push(box({ Config: { Labels: old.Labels, Env: [] } }));
  expect(await call("state", { id: "survival" })).toEqual([200, expect.objectContaining({ outdated: true, template: old.Labels["specula.template"], wanted: good })]);
  expect(await call("start", { id: "survival" })).toEqual([409, { problem: "outdated" }]);
  expect(fake.changes()).toEqual([]);
});

test("one whose network is gone is told, and remove and create repair it", async () => {
  const { call, boxes, nets, fake } = await start();
  boxes.push(box());
  expect(await call("state", { id: "survival" })).toEqual([200, expect.objectContaining({ outdated: true, wanted: good })]);
  for (const name of ["start", "join"]) expect(await call(name, { id: "survival" }), name).toEqual([409, { problem: "outdated" }]);
  expect(fake.changes()).toEqual([]);
  for (const [name, body] of [["remove", { id: "survival" }], ["create", good], ["start", { id: "survival" }]] as const) expect(await call(name, body), name).toEqual([200, {}]);
  expect(nets).toHaveLength(1);
});

test("a paused one counts as running", async () => {
  const { call, boxes } = await start();
  boxes.push(box({ State: { Running: false, Paused: true, StartedAt: "2026-12-28T10:00:00Z" } }));
  expect(await call("state", { id: "survival" })).toEqual([200, expect.objectContaining({ running: true })]);
  expect(await call("list", {})).toEqual([200, expect.objectContaining({ servers: [{ id: "survival", running: true }] })]);
  expect(await call("remove", { id: "survival" })).toEqual([409, { problem: "runs" }]);
});

test("not more servers than ports, also when many are made at once", async () => {
  const { call, boxes, fake } = await start({ ports: { from: 25570, to: 25571 } });
  boxes.push(box());
  const two = await Promise.all(["hub", "creative"].map((id) => call("create", { ...good, id, port: 25571 })));
  expect(two.filter(([status]) => status === 200).length).toBeLessThan(2);
  if (boxes.length < 2) expect(await call("create", { ...good, id: "hub", port: 25571 })).toEqual([200, {}]);
  const before = fake.changes().length;
  expect(await call("create", { ...good, id: "lobby", port: 25571 })).toEqual([400, { problem: "refused", field: "port" }]);
  expect(fake.changes()).toHaveLength(before);
  expect(boxes).toHaveLength(2);
});

test("one from before the range got smaller takes no place from the others", async () => {
  const { call, boxes } = await start({ ports: { from: 25570, to: 25570 } });
  const { Labels } = buildTemplate({ ...good, id: "hub", port: 25571 }, INSTALL).container;
  boxes.push(box({ Id: "d".repeat(64), Name: "/specula-mc-hub", Config: { Labels, Env: [] } }));
  expect(await call("create", good)).toEqual([200, {}]);
  expect(await call("create", { ...good, id: "lobby" })).toEqual([400, { problem: "refused", field: "port" }]);
  expect(await call("list", {})).toEqual([200, expect.objectContaining({ servers: [{ id: "hub", running: false }, { id: "survival", running: false }] })]);
});

test("every call to Docker has a time limit, only a pull and a stop have a long one, and a measuring a short one", async () => {
  const limits = vi.spyOn(AbortSignal, "timeout");
  onTestFinished(() => limits.mockRestore());
  const { call, fake } = await start({ image: false, on: ({ path }) => (path.endsWith("/stats") ? [200, { memory_stats: {} }] : undefined) });
  for (const [name, body] of [["create", good], ["join", { id: "survival" }], ["start", { id: "survival" }], ["stats", { id: "survival" }], ["stop", { id: "survival" }], ["remove", { id: "survival" }], ["list", {}]] as const) expect((await call(name, body))[0], name).toBe(200);
  expect(limits.mock.calls).toHaveLength(fake.asked.length);
  const long = fake.asked.map(({ path }, n) => [path.split("/").at(-1), limits.mock.calls[n][0]]).filter(([, limit]) => limit !== 30_000);
  // A stop takes up to 190 seconds.
  expect(long).toEqual([["create", 30 * 60_000], ["json", 8000], ["stats", expect.any(Number)], ["stop", 220_000]]);
});

test("a measuring has one end for both of its calls: a look at the container that hangs ends it, a slow one leaves less for the rest", async () => {
  const real = AbortSignal.timeout;
  // A hundred times as fast.
  const limits = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => real.call(AbortSignal, ms / 100));
  onTestFinished(() => limits.mockRestore());
  let pause: number | null = null;
  const { call, boxes, fake } = await start({
    on({ path }, res) {
      if (path.endsWith("/stats")) return [200, { memory_stats: {} }];
      if (pause !== null) setTimeout(() => res.end(JSON.stringify(boxes[0])), pause);
      return "taken";
    },
  });
  boxes.push(box());
  expect(await call("stats", { id: "survival" })).toEqual([503, { problem: "docker" }]);
  expect([fake.asked.length, limits.mock.calls]).toEqual([1, [[8000]]]);
  limits.mockImplementation((ms) => real.call(AbortSignal, ms));
  pause = 200;
  expect((await call("stats", { id: "survival" }))[0]).toBe(200);
  const [, first, rest] = limits.mock.calls.map(([ms]) => ms);
  expect([first, rest > 0 && rest <= 7810, limits.mock.calls.length]).toEqual([8000, true, 3]);
});

test("the same trouble is in the log once for each call and server, and again after it was gone", async () => {
  let broken = true;
  const { call, boxes, lines } = await start({ on: ({ path }) => (broken && /\/json$|\/stats$/.test(path) ? [500, { message: SECRET }] : path.endsWith("/stats") ? [200, { memory_stats: {} }] : undefined) });
  boxes.push(box());
  const round = async () => {
    for (const name of ["state", "stats"]) for (const id of ["survival", "creative"]) await call(name, { id });
  };
  await round();
  await round();
  expect(lines.map((line) => line.split(":")[0])).toEqual(["state survival", "state creative", "stats survival", "stats creative"]);
  broken = false;
  await call("stats", { id: "survival" });
  broken = true;
  await round();
  expect(lines.slice(4).map((line) => line.split(":")[0])).toEqual(["stats survival"]);
});

test("a taken name is an error and stays as it is", async () => {
  const { call, boxes, nets, fake } = await start();
  boxes.push(box({ Config: { Labels: {}, Env: [] } }));
  expect(await call("create", good)).toEqual([409, { problem: "exists" }]);
  boxes.length = 0;
  nets.push({ ...net(), Labels: {} });
  expect(await call("create", good)).toEqual([409, { problem: "exists" }]);
  // Only the try to make the network, which Docker refused.
  expect(fake.changes().map(({ path }) => path)).toEqual(["/networks/create"]);
  expect(nets).toHaveLength(1);
  // A network of that name which is not ours is not removed either.
  expect(await call("remove", { id: "survival" })).toEqual([404, { problem: "missing" }]);
  expect(nets).toHaveLength(1);
});

test("when the container fails its network goes again, also when Docker made it and never answered", async () => {
  let how = "fails";
  const { call, boxes, nets } = await start({
    on: ({ path }, res) => {
      if (path !== "/containers/create") return;
      if (how === "fails") return [500, { message: `range of CPUs is from 0.01 to 1.00 ${SECRET}` }];
      boxes.push(box());
      res.destroy();
      return "taken";
    },
  });
  expect(await call("create", good)).toEqual([500, { problem: "failed" }]);
  expect(nets).toEqual([]);
  how = "dies";
  expect(await call("create", good)).toEqual([503, { problem: "docker" }]);
  expect([boxes, nets]).toEqual([[], []]);
});

test("one that runs already is not taken away after half a create", async () => {
  const { call, boxes, nets, fake, lines } = await start({
    on: ({ path }, res) => {
      if (path !== "/containers/create") return;
      boxes.push(box({ State: { Running: true } }));
      nets[0].Containers[KEY] = {};
      res.destroy();
      return "taken";
    },
  });
  expect(await call("create", good)).toEqual([503, { problem: "docker" }]);
  expect([boxes.length, nets.length]).toEqual([1, 1]);
  expect(fake.calls().filter((one) => one.startsWith("DELETE /containers"))).toEqual([]);
  expect(lines.join("\n")).toContain("something is left");
});

test("remove takes away a network that was left alone", async () => {
  const { call, nets } = await start();
  nets.push(net());
  expect(await call("remove", { id: "survival" })).toEqual([200, {}]);
  expect(nets).toEqual([]);
});

test("a missing image is loaded by its digest, and without it nothing is made", async () => {
  const { call, fake } = await start({ image: false });
  expect(await call("create", good)).toEqual([200, {}]);
  const [pull] = fake.changes();
  expect([pull.path, ...pull.query]).toEqual(["/images/create", ["fromImage", "itzg/minecraft-server"], ["tag", expect.stringMatching(/^sha256:[\da-f]{64}$/)]]);
  const without = await start({ image: false, on: ({ path }) => (path === "/images/create" ? [200, { errorDetail: { message: `toomanyrequests ${SECRET}` } }] : undefined) });
  expect(await without.call("create", good)).toEqual([502, { problem: "image" }]);
  expect(without.fake.changes().map(({ path }) => path)).toEqual(["/images/create"]);
  expect(without.lines.at(-1)).toContain("the registry allows no more downloads for now");
});

test("list says for which Java the image is loaded, and looks for nothing else", async () => {
  const java21 = made.Image;
  const { call, fake } = await start({ image: false, on: ({ path }) => (decodeURIComponent(path) === `/images/${java21}/json` ? [200, {}] : undefined) });
  expect(await call("list", {})).toEqual([200, expect.objectContaining({ images: [21] })]);
  expect([fake.changes(), fake.calls().filter((line) => line.includes("/images/")).length]).toEqual([[], 4]);
});

test("without the volume Docker is not asked to make one", async () => {
  const { call, fake } = await start({ volume: false });
  expect(await call("create", good)).toEqual([409, { problem: "folder" }]);
  expect(fake.changes()).toEqual([]);
});

test.each([
  ["Bind for 0.0.0.0:25570 failed: port is already allocated", 409, "port"],
  ["cannot access path /var/lib/docker/volumes/specula_data/_data/servers/survival: no such file or directory", 409, "folder"],
  ["anything", 500, "failed"],
])("a start that Docker refuses: %s", async (message, status, problem) => {
  const { call, boxes, nets } = await start({ on: ({ path }) => (path.endsWith("/start") ? [500, { message: `${message} PASSWORD=${SECRET}` }] : undefined) });
  boxes.push(box());
  nets.push(net());
  expect(await call("start", { id: "survival" })).toEqual([status, { problem }]);
});

test("state has only our own few fields", async () => {
  const { call, boxes, nets } = await start();
  boxes.push(box());
  nets.push(net());
  const rest = { template: made.Labels["specula.template"], outdated: false, wanted: good };
  expect(await call("state", { id: "survival" })).toEqual([200, { ...rest, running: false, since: Date.parse("2026-12-28T11:00:00Z"), exitCode: 137, outOfMemory: true, address: null }]);
  boxes[0].State = { Running: true, StartedAt: "2026-12-28T12:00:00.123456789Z", FinishedAt: "2026-12-28T11:00:00Z", ExitCode: 0, OOMKilled: false };
  expect(await call("state", { id: "survival" })).toEqual([200, { ...rest, running: true, since: Date.parse("2026-12-28T12:00:00.123Z"), exitCode: null, outOfMemory: false, address: "192.0.2.2" }]);
});

test("stats are a few numbers: memory without what is only cached, cpu in percent of the server's limit", async () => {
  const measured = {
    memory_stats: { usage: 3e9, limit: 4e9, stats: { inactive_file: 1e9 } },
    cpu_stats: { cpu_usage: { total_usage: 3e9 }, system_cpu_usage: 20e9, online_cpus: 8 },
    precpu_stats: { cpu_usage: { total_usage: 2e9 }, system_cpu_usage: 12e9, online_cpus: 8 },
    secret: SECRET,
  };
  let answer: unknown = measured;
  const { call, boxes, fake } = await start({ on: ({ path }) => (path.endsWith("/stats") ? [200, answer] : undefined) });
  boxes.push(box());
  // One core of the two it may use.
  expect(await call("stats", { id: "survival" })).toEqual([200, { memory: { used: 2e9, limit: 4e9 }, cpu: 50 }]);
  expect(fake.asked.at(-1)!.query.get("stream")).toBe("false");
  // What Docker says about one that stands still.
  answer = { memory_stats: {}, cpu_stats: { cpu_usage: { total_usage: 0 } }, precpu_stats: { cpu_usage: { total_usage: 0 } } };
  expect(await call("stats", { id: "survival" })).toEqual([200, { memory: { used: 0, limit: 0 }, cpu: 0 }]);
  answer = { ...measured, memory_stats: { usage: SECRET, limit: 1 } };
  expect(await call("stats", { id: "survival" })).toEqual([500, { problem: "failed" }]);
});

test("list has ours, and says when Docker is older than 28.0.0, once in the log", async () => {
  const { call, boxes, lines, look } = await start({ version: "27.5.1" });
  boxes.push(box(), box({ Name: "/creative" }), box({ Name: "/specula-mc-hub", Config: { Labels: { "specula.project": "specula", "specula.server": "hub" }, Env: [] }, State: { Running: true } }));
  for (let i = 0; i < 2; i++) {
    expect(await call("list", {})).toEqual([200, { servers: [{ id: "survival", running: false }, { id: "hub", running: true }], docker: { version: "27.5.1", old: true }, images: [8, 17, 21, 25] }]);
  }
  expect(lines).toEqual([expect.stringContaining("Docker 27.5.1 is older than 28.0.0")]);
  for (const version of ["28.0.0", "29.10.1", "100.0.0"]) {
    const now = await start({ version });
    expect(await now.look()).toEqual({ version, old: false });
    expect(now.lines).toEqual([]);
  }
  expect(await look()).toEqual({ version: "27.5.1", old: true });
});

test("a Docker before 26 does not speak our version: a code of its own, and the log names it", async () => {
  const { call, lines } = await start({ version: "24.0.7", on: ({ path }) => (path === "/version" ? undefined : [400, { message: `client version 1.45 is too new. Maximum supported API version is 1.43 ${SECRET}` }]) });
  for (const [name, body] of [["list", {}], ["state", { id: "survival" }], ["create", good]] as const) expect(await call(name, body), name).toEqual([503, { problem: "old" }]);
  expect(lines[0]).toContain("Docker 24.0.7 is older than 28.0.0");
});

test("Docker dies, answers rubbish or an error with a password in it: a short code, and the next call works", async () => {
  let how = 0;
  const bad: ((res: ServerResponse) => [number, unknown] | "taken")[] = [
    (res) => (res.writeHead(200, { "content-length": "999" }), res.write(`{"Env":"${SECRET}`, () => res.destroy()), "taken"),
    () => [200, `{"Env": ${SECRET}`],
    () => [200, [SECRET]],
    () => [200, { Name: "/specula-mc-survival", Id: "../../x", Config: { Labels: made.Labels }, State: {} }],
    () => [500, { message: `PASSWORD=${SECRET}\n\u001b[31m` }],
    () => [500, SECRET],
  ];
  const { call, boxes, lines } = await start({ on: ({ path }, res) => (path.endsWith("/json") && how < bad.length ? bad[how](res) : undefined) });
  boxes.push(box());
  for (; how < bad.length; how++) expect(await call("state", { id: "survival" }), `${how}`).toEqual(how ? [500, { problem: "failed" }] : [503, { problem: "docker" }]);
  expect((await call("state", { id: "survival" }))[0]).toBe(200);
  expect(lines.length).toBeGreaterThan(2);
});

test("join needs exactly one backend of this install", async () => {
  const { call, backends, boxes, nets, fake } = await start();
  boxes.push(box());
  nets.push(net());
  const one = backends[0];
  const label = (labels: object) => ({ ...one, Id: "d".repeat(64), Labels: { ...one.Labels, ...labels } });
  for (const list of [[], [one, label({})], [label({ "com.docker.compose.project": "other" })], [label({ "com.docker.compose.service": "bot" })]]) {
    backends.splice(0, 9, ...list);
    expect(await call("join", { id: "survival" })).toEqual([500, { problem: "failed" }]);
  }
  expect(fake.changes()).toEqual([]);
  // A command that runs in a container of its own beside it.
  // And one that someone started from the image, which has the labels of its build.
  backends.splice(0, 9, one, label({ "com.docker.compose.oneoff": "True" }), label({ "com.docker.compose.oneoff": undefined }));
  expect(await call("join", { id: "survival" })).toEqual([200, {}]);
  expect(fake.changes().map(({ body }) => body)).toEqual([{ Container: BACKEND }]);
});

test("a backend that is in the network by now is fine", async () => {
  const { call, boxes, nets } = await start({ on: ({ path }) => (path.endsWith("/connect") ? [403, { message: "endpoint with name specula-backend-1 already exists in network specula-mc-survival" }] : undefined) });
  boxes.push(box());
  nets.push(net());
  expect(await call("join", { id: "survival" })).toEqual([200, {}]);
});

test("the log comes without Docker's frames, from the last lines or a time on", async () => {
  const { logs, boxes, fake } = await start({
    on: ({ path }, res) => {
      if (!path.endsWith("/logs")) return;
      res.writeHead(200);
      for (const text of ["one\n", "\u001b[31mtwo\n"]) res.write(frame(text));
      res.end(frame("three\n", { stream: 2 }));
      return "taken";
    },
  });
  boxes.push(box());
  expect(await logs({})).toEqual({ status: 200, text: "one\n\u001b[31mtwo\nthree\n", broke: false });
  expect(await logs({ tail: null, since: 1_798_000_000_123, follow: true })).toMatchObject({ status: 200 });
  expect(fake.asked.filter(({ path }) => path.endsWith("/logs")).map(({ query }) => `${query}`)).toEqual(["stdout=true&stderr=true&timestamps=true&follow=false&tail=100", "stdout=true&stderr=true&timestamps=true&follow=true&since=1798000000.123"]);
  for (const [field, body] of Object.entries({ tail: { tail: 10_001 }, since: { since: 5 }, follow: { follow: "true" }, id: { id: "a/b" }, more: { more: 1 } })) expect(await logs(body)).toMatchObject({ status: 400, text: JSON.stringify({ problem: "refused", field }) });
  expect(await logs({ tail: null })).toMatchObject({ status: 400 });
  expect(await logs({ tail: "1&follow=true" })).toMatchObject({ status: 400 });
});

test("a frame of 4 GB, or a log that breaks off, ends it and the memory stays flat", async () => {
  let head = frame("", { length: 2 ** 32 - 1 });
  let sent = 0;
  const { logs, boxes, call } = await start({
    on: ({ path }, res) => {
      if (!path.endsWith("/logs")) return;
      res.writeHead(200);
      res.on("error", () => {});
      res.write(frame("good\n"));
      if (!head.length) return res.write(frame("half", { length: 100 }), () => res.destroy()), "taken";
      res.write(head);
      const more = () => {
        while (!res.destroyed && sent < 1e9) {
          sent += 65536;
          if (!res.write(Buffer.alloc(65536, 97))) return void res.once("drain", more);
        }
      };
      more();
      return "taken";
    },
  });
  boxes.push(box());
  const ended = await logs({});
  expect(ended).toMatchObject({ status: 200, broke: true });
  expect(ended.text.length).toBeLessThan(10);
  expect(sent).toBeLessThan(50e6);
  head = Buffer.alloc(0);
  expect(await logs({})).toEqual({ status: 200, text: "good\nhalf", broke: true });
  expect((await call("state", { id: "survival" }))[0]).toBe(200);
});

test("a reader that goes ends Docker's side, one that does not read holds it, and each server of the range can have one", async () => {
  const open = new Set<ServerResponse>();
  let sent = 0;
  const { call, boxes, socket } = await start({
    on: ({ path }, res) => {
      if (!path.endsWith("/logs")) return;
      open.add(res);
      res.on("close", () => open.delete(res)).on("error", () => {});
      res.writeHead(200);
      res.write(frame("first\n"));
      // Only the first one has much to say.
      if (open.size > 1) return "taken";
      const more = () => {
        while (!res.destroyed) {
          sent += 16_384;
          if (!res.write(frame("x".repeat(16_384)))) return void res.once("drain", more);
        }
      };
      more();
      return "taken";
    },
  });
  boxes.push(box());
  const text = JSON.stringify({ id: "survival", tail: 10, since: null, follow: true });
  const readers = [];
  // 35 ports and a few more.
  for (let n = 0; n < 45; n++) {
    const line = connect(socket).on("error", () => {});
    line.write(`POST /logs HTTP/1.1\r\nHost: helper\r\nContent-Length: ${text.length}\r\n\r\n${text}`);
    await once(line, "readable");
    readers.push(line);
  }
  expect(open.size).toBe(45);
  expect(await call("logs", JSON.parse(text))).toEqual([429, { problem: "busy" }]);
  let before = -1;
  // It stands still once every buffer on the way is full.
  await expect.poll(() => { const still = sent === before; before = sent; return still; }, { interval: 200 }).toBe(true);
  expect(sent).toBeLessThan(20e6);
  for (const line of readers) line.destroy();
  await expect.poll(() => open.size).toBe(0);
  const again = connect(socket);
  onTestFinished(() => void again.destroy());
  again.write(`POST /logs HTTP/1.1\r\nHost: helper\r\nContent-Length: ${text.length}\r\n\r\n${text}`);
  expect(String((await once(again, "data"))[0])).toMatch(/^HTTP\/1\.1 200/);
});

test("only one call for each connection, so nothing stays open behind it", async () => {
  const open = new Set<ServerResponse>();
  let most = 0;
  const { boxes, socket, logs } = await start({
    on: ({ path }, res) => {
      if (!path.endsWith("/logs")) return;
      open.add(res);
      most = Math.max(most, open.size);
      res.on("close", () => open.delete(res)).on("error", () => {});
      res.writeHead(200);
      res.write(frame("first\n"));
      return "taken";
    },
  });
  boxes.push(box());
  for (const version of ["1.1", "1.0"]) {
    const ask = (tail: unknown) => {
      const text = JSON.stringify({ id: "survival", tail, since: null, follow: true });
      return `POST /logs HTTP/${version}\r\nHost: helper\r\nConnection: keep-alive\r\nContent-Length: ${text.length}\r\n\r\n${text}`;
    };
    const line = connect(socket).on("error", () => {}).resume();
    // The first one ends by itself.
    line.write(ask("x") + ask(10).repeat(20));
    await new Promise((resolve) => setTimeout(resolve, 300));
    line.destroy();
    await expect.poll(() => open.size, { message: version }).toBe(0);
  }
  expect(most).toBe(0);
  setTimeout(() => open.forEach((res) => res.end()), 300);
  expect(await logs({ follow: true })).toMatchObject({ status: 200, text: "first\n" });
});

test("a caller that goes away in its body is no mistake of the helper", async () => {
  const { socket, lines, fake } = await start();
  const line = connect(socket).on("error", () => {});
  line.write("POST /list HTTP/1.1\r\nHost: helper\r\nContent-Length: 50\r\n\r\n{");
  await new Promise((resolve) => setTimeout(resolve, 50));
  line.destroy();
  await expect.poll(() => lines).toEqual(["list: refused (body), the caller went away"]);
  expect(fake.asked).toEqual([]);
});

test("changes of one server wait for each other, a look and another server do not", async () => {
  let letGo = () => {};
  const { call, boxes, fake, socket } = await start({
    on: ({ path }, res) => {
      if (!path.endsWith("/stop")) return;
      letGo = () => res.writeHead(204).end();
      return "taken";
    },
  });
  boxes.push(box({ State: { Running: true } }));
  const stop = call("stop", { id: "survival" });
  await expect.poll(() => fake.calls().at(-1)).toMatch(/stop$/);
  // Gives up while it waits, so it is not done later either.
  const gone = connect(socket);
  gone.write('POST /start HTTP/1.1\r\nHost: helper\r\nContent-Length: 17\r\n\r\n{"id":"survival"}');
  await new Promise((resolve) => setTimeout(resolve, 50));
  const remove = call("remove", { id: "survival" });
  gone.destroy();
  expect((await call("state", { id: "survival" }))[0]).toBe(200);
  expect(await call("create", { ...good, id: "hub", port: 25571 })).toEqual([200, {}]);
  expect(fake.calls().filter((one) => one.startsWith("DELETE") || one.endsWith("/start"))).toEqual([]);
  boxes[0].State = { Running: false };
  letGo();
  expect(await stop).toEqual([200, {}]);
  expect(await remove).toEqual([200, {}]);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(fake.calls().filter((one) => one.startsWith("DELETE") || one.endsWith("/start"))).toEqual([`DELETE /containers/${KEY}`]);
});
