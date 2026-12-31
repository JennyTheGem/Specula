import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { CONFIRMED } from "./auth/sessions.ts";
import { createHelper, type ServerState } from "./docker/helper.ts";
import { buildTemplate } from "./docker/template.ts";
import { fakeDocker, testSocket } from "./docker/testDocker.ts";
import { DockerError, openDockerHelper, type DockerProblem } from "./dockerHelper.ts";
import { serverFiles } from "./serverFiles.ts";
import { filledApp } from "./testAccounts.ts";
import { testFolder } from "./testParts.ts";

/** Stands in for the Docker helper. containers: whether each one runs. fail makes a call fail, and hold makes it wait for the function it returns. */
function pretend(containers: Record<string, boolean> = {}) {
  const there = new Map(Object.entries(containers));
  const asked: string[] = [];
  const failing = new Map<string, DockerProblem>();
  const held = new Map<string, Promise<void>>();
  const call = async (name: string, id = "") => {
    asked.push(`${name} ${id}`.trim());
    await held.get(name);
    const problem = failing.get(`${name} ${id}`) ?? failing.get(name);
    if (problem) throw new DockerError(problem);
  };
  return {
    there,
    asked,
    fail: (what: string, problem: DockerProblem | null) => void (problem ? failing.set(what, problem) : failing.delete(what)),
    hold(name: string) {
      let go = () => {};
      held.set(name, new Promise((resolve) => (go = resolve)));
      return () => (held.delete(name), go());
    },
    helper: {
      async list() {
        await call("list");
        return { servers: [...there].map(([id, running]) => ({ id, running })), docker: { version: "29.10.1", old: false } };
      },
      async state(id: string) {
        await call("state", id);
        return there.has(id) ? ({ running: there.get(id) } as ServerState) : null;
      },
      async stop(id: string) {
        await call("stop", id);
        there.set(id, false);
      },
      join: (id: string) => call("join", id),
      async remove(id: string) {
        await call("remove", id);
        if (there.get(id)) throw new DockerError("runs");
        if (!there.delete(id)) throw new DockerError("missing");
      },
    },
  };
}

/** The filled app on a clock of its own, with a pretended helper, or none at all. */
async function filled(docker: ReturnType<typeof pretend> | null, more: object = {}) {
  let time = 1_800_000_000_000;
  const said: string[] = [];
  const all = await filledApp({ clock: () => time, steady: () => time, config: { dataDir: testFolder() }, docker: { pause: 5, tries: 1, helper: docker?.helper ?? null, say: (line) => void said.push(line), ...more } });
  const { db, config, live } = all.parts;
  for (const id of ["survival", "creative"]) await serverFiles(config.dataDir, id).create();
  return {
    ...all,
    said,
    pass: (ms: number) => void (time += ms),
    as: async (name: string) => {
      const page = all.open();
      await page.signIn(name);
      return page;
    },
    folders: () => (existsSync(join(config.dataDir, "servers")) ? readdirSync(join(config.dataDir, "servers")).sort() : []),
    servers: () => db.prepare("SELECT id FROM servers WHERE removedAt IS NULL ORDER BY rowid").pluck().all(),
    log: () => db.prepare("SELECT kind, name, server, serverName FROM activity WHERE kind <> 'signIn' ORDER BY id").raw().all() as string[][],
    end: () => live.close(),
  };
}
const REMOVE = ["DELETE", "/api/servers/survival"] as const;
const DONE = [204, ""];
const REMOVED = { type: "removed", serverId: "survival" };

test("a stopped server goes at once for everyone who sees it, then its container, and its folder stays", async () => {
  const docker = pretend({ survival: false, creative: true });
  const { as, folders, servers, log, parts, said, end } = await filled(docker);
  const [adam, mira, jonas] = [await as("adam"), await as("mira"), await as("jonas")];
  const streams = [await adam.listen(), await mira.listen(), await jonas.listen()];
  const go = docker.hold("remove");
  expect(await adam.call(...REMOVE)).toEqual(DONE);
  // Its container is still there.
  expect([servers(), docker.there.has("survival")]).toEqual([["creative"], true]);
  expect(streams[0].heard().slice(-3)).toEqual([REMOVED, { type: "activity" }, { type: "accounts" }]);
  for (const stream of streams.slice(1)) expect(stream.heard().at(-1)).toEqual(REMOVED);
  expect(((await mira.call("GET", "/api/session"))[1] as { account: { servers: object } }).account.servers).toEqual({});
  expect(parts.db.prepare("SELECT count(*) FROM roles").pluck().get()).toBe(0);
  go();
  await expect.poll(() => docker.there.has("survival")).toBe(false);
  expect(docker.asked).toEqual(["state survival", "remove survival"]);
  expect([folders(), said, log()]).toEqual([["creative", "survival"], [], [["serverRemoved", "adam", "survival", "survival"]]]);
  end();
});

test("nobody hears of a server they do not see", async () => {
  const { as, end } = await filled(pretend());
  const [adam, mira] = [await as("adam"), await as("mira")];
  const stream = await mira.listen();
  expect(await adam.call("DELETE", "/api/servers/creative")).toEqual(DONE);
  expect(stream.text()).not.toContain("creative");
  end();
});

test("one that runs stays, and so does one of which nobody can tell", async () => {
  const docker = pretend({ survival: true });
  const { as, servers, log, end } = await filled(docker, { longestLook: 20 });
  const page = await as("olivia");
  const stream = await page.listen();
  expect(await page.call(...REMOVE)).toEqual([409, { error: "running" }]);
  for (const problem of ["noHelper", "docker", "late", "answer", "failed"] as const) {
    docker.fail("state", problem);
    expect([problem, await page.call(...REMOVE)]).toEqual([problem, [503, { error: "noDocker" }]]);
  }
  docker.fail("state", null);
  // Docker hangs.
  const go = docker.hold("state");
  expect(await page.call(...REMOVE)).toEqual([503, { error: "noDocker" }]);
  go();
  expect([servers(), log(), docker.asked.filter((call) => !call.startsWith("state"))]).toEqual([["survival", "creative"], [], []]);
  expect(stream.text()).not.toMatch(/removed/);
  docker.there.set("survival", false);
  expect(await page.call(...REMOVE)).toEqual(DONE);
  end();
});

test("without a helper there is no container, so it works", async () => {
  const { as, servers, said } = await filled(null);
  expect(await (await as("adam")).call(...REMOVE)).toEqual(DONE);
  expect([servers(), said]).toEqual([["creative"], []]);
});

test("one action at a time for each server, until the container is gone", async () => {
  const docker = pretend({ survival: false, creative: false });
  const { as, servers } = await filled(docker);
  const page = await as("adam");
  const go = docker.hold("state");
  const first = page.call(...REMOVE);
  await expect.poll(() => docker.asked.length).toBe(1);
  expect(await page.call(...REMOVE)).toEqual([503, { error: "busy" }]);
  const other = page.call("DELETE", "/api/servers/creative");
  await expect.poll(() => docker.asked.length).toBe(2);
  const goOn = docker.hold("remove");
  go();
  expect([await first, await other]).toEqual([DONE, DONE]);
  // It is gone for the page, whatever still happens to its container.
  expect(await page.call(...REMOVE)).toEqual([404, { error: "unknown" }]);
  goOn();
  await expect.poll(() => docker.there.size).toBe(0);
  expect(servers()).toEqual([]);
});

test("it asks for the password when that is long ago, and only for one that could be removed", async () => {
  const docker = pretend({ survival: true });
  const { as, pass, servers } = await filled(docker);
  const page = await as("adam");
  pass(CONFIRMED);
  expect(await page.call(...REMOVE)).toEqual([409, { error: "running" }]);
  docker.there.set("survival", false);
  expect(await page.call(...REMOVE)).toEqual([403, { error: "confirm" }]);
  expect(servers()).toEqual(["survival", "creative"]);
  await page.send("POST", "/api/session/confirm", { password: "correct-horse-battery" });
  expect(await page.call(...REMOVE)).toEqual(DONE);
});

test("whoever loses the right while Docker is asked removes nothing, and neither does an error on the way", async () => {
  const docker = pretend({ survival: false });
  const { as, parts, ids, servers, end } = await filled(docker);
  const [adam, olivia, mira] = [await as("adam"), await as("olivia"), await as("mira")];
  const stream = await mira.listen();
  const go = docker.hold("state");
  const answer = adam.call(...REMOVE);
  await expect.poll(() => docker.asked.length).toBe(1);
  parts.db.prepare("UPDATE accounts SET admin = 0 WHERE id = ?").run(ids.adam);
  go();
  expect(await answer).toEqual([403, { error: "forbidden" }]);
  parts.db.exec("CREATE TRIGGER full BEFORE DELETE ON roles BEGIN SELECT raise(ABORT, 'disk full'); END");
  expect((await olivia.send(...REMOVE)).statusCode).toBe(500);
  expect([servers(), stream.text().includes("removed"), docker.asked]).toEqual([["survival", "creative"], false, ["state survival", "state survival"]]);
  end();
});

test("when the container cannot be taken away the server is removed all the same, and one line says so", async () => {
  const docker = pretend({ survival: false });
  const { as, servers, said } = await filled(docker);
  docker.fail("remove", "docker");
  const page = await as("adam");
  expect(await page.call(...REMOVE)).toEqual(DONE);
  await expect.poll(() => said).toHaveLength(1);
  expect(said[0]).toMatch(/^The container of the removed server survival is still there, .+ Docker helper: docker\.$/);
  expect(servers()).toEqual(["creative"]);
});

const GONE = (id: string, name = id) => ["containerRemoved", "server", id, name];

test("a start takes away every container without a server and connects the servers that run", async () => {
  const docker = pretend({ survival: true, creative: false, old: true, "never-added": false });
  const { parts, as, folders, servers, log, said, end } = await filled(docker);
  const page = await as("adam");
  const stream = await page.listen();
  await serverFiles(parts.config.dataDir, "old").create();
  await parts.control.begin();
  expect([...docker.there]).toEqual([["survival", true], ["creative", false]]);
  expect(docker.asked.filter((call) => / (old|survival)$/.test(call))).toEqual(["join survival", "stop old", "remove old"]);
  expect(docker.asked).not.toContain("stop never-added");
  expect(log().sort()).toEqual([GONE("never-added"), GONE("old")]);
  expect(stream.heard().at(-1)).toEqual({ type: "activity" });
  expect(((await page.call("GET", "/api/activity"))[1] as { entries: object[] }).entries[0]).toMatchObject({ kind: "containerRemoved", by: "server" });
  expect([folders(), servers()]).toEqual([["creative", "old", "survival"], ["survival", "creative"]]);
  expect(said).toEqual(["Docker helper: reached, with Docker 29.10.1."]);
  end();
});

test("one that fails keeps no other one from its turn, each gets one line, and the next start tries again", async () => {
  const docker = pretend({ old: true, "never-added": true, survival: true, creative: true });
  const { parts, log, said } = await filled(docker);
  docker.fail("stop old", "late");
  docker.fail("join survival", "failed");
  await parts.control.begin();
  expect([[...docker.there.keys()], log()]).toEqual([["old", "survival", "creative"], [GONE("never-added")]]);
  expect(docker.asked).toContain("join creative");
  expect(said.slice(1).sort()).toEqual(["Connect the server survival: DockerError: Docker helper: failed", "Take away the container of no server, old: DockerError: Docker helper: late"]);
  docker.fail("stop old", null);
  await parts.control.begin();
  expect(docker.there.has("old")).toBe(false);
});

test("a removal that broke off is finished by the next start, also when only its network is left", async () => {
  const docker = pretend({ survival: false });
  const { parts, as, log } = await filled(docker);
  docker.fail("remove", "docker");
  await (await as("adam")).send(...REMOVE);
  await expect.poll(() => docker.asked).toContain("remove survival");
  docker.fail("remove", null);
  await parts.control.begin();
  expect([docker.there.size, log().map(([kind]) => kind)]).toEqual([0, ["serverRemoved", "containerRemoved"]]);
  docker.asked.length = 0;
  await parts.control.begin();
  // survival is removed, old was before.
  expect(docker.asked.sort()).toEqual(["list", "remove old", "remove survival"]);
  expect(log()).toHaveLength(2);
});

test("a server that is being removed right now is left to that", async () => {
  const docker = pretend({ survival: false });
  const { parts, as, log, said } = await filled(docker);
  const go = docker.hold("remove");
  await (await as("adam")).send(...REMOVE);
  const begun = parts.control.begin();
  await expect.poll(() => docker.asked).toContain("remove old");
  go();
  await begun;
  await expect.poll(() => docker.there.size).toBe(0);
  expect([docker.asked.filter((call) => call === "remove survival").length, log().length, said.length]).toEqual([1, 1, 1]);
});

test("a removal that ends while the list is on its way is not in the log twice", async () => {
  const docker = pretend({ survival: false });
  const { list } = docker.helper;
  let go = () => {};
  const late = new Promise<void>((resolve) => (go = resolve));
  docker.helper.list = async () => {
    const found = await list();
    await late;
    return found;
  };
  const { parts, as, log, said } = await filled(docker);
  const begun = parts.control.begin();
  await (await as("adam")).send(...REMOVE);
  await expect.poll(() => docker.there.size).toBe(0);
  go();
  await begun;
  expect(docker.asked.filter((call) => call === "remove survival")).toHaveLength(2);
  expect([log().map(([kind]) => kind), said.length]).toEqual([["serverRemoved"], 1]);
});

test("before the setup is done nothing goes", async () => {
  const docker = pretend({ "from-before": true });
  const { parts } = await filled(docker);
  parts.db.exec("DELETE FROM owner");
  await parts.control.begin();
  expect([docker.asked, [...docker.there]]).toEqual([["list"], [["from-before", true]]]);
});

test("a helper that comes late is waited for with one line, and not any more once the app closes", async () => {
  const docker = pretend({ old: false });
  const { app, parts, said } = await filled(docker);
  docker.fail("list", "noHelper");
  const begun = parts.control.begin();
  await expect.poll(() => docker.asked.length).toBeGreaterThan(4);
  expect(said).toEqual(["Docker helper: not reached (noHelper). Minecraft servers cannot be started."]);
  docker.fail("list", null);
  await begun;
  expect([docker.there.size, said.slice(1)]).toEqual([0, ["Docker helper: reached, with Docker 29.10.1."]]);

  docker.fail("list", "docker");
  const again = parts.control.begin();
  await expect.poll(() => said.length).toBe(3);
  await app.close();
  await again;
  const asked = docker.asked.length;
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(docker.asked).toHaveLength(asked);
});

test("a helper that comes late and cannot be used says why, once", async () => {
  const docker = pretend();
  const { app, parts, said } = await filled(docker);
  docker.fail("list", "noHelper");
  const begun = parts.control.begin();
  await expect.poll(() => docker.asked.length).toBeGreaterThan(2);
  docker.fail("list", "old");
  await expect.poll(() => said.length).toBe(2);
  const asked = docker.asked.length;
  await expect.poll(() => docker.asked.length).toBeGreaterThan(asked + 2);
  await app.close();
  await begun;
  expect(said[1]).toMatch(/Docker is older than 26 .+ Update it\.$/);
  expect(said).toHaveLength(2);
});

test("with the real helper a container of another project, or one that only looks like ours, is not touched", async () => {
  const named = (project: string, id: string, labels?: object) => {
    const { container } = buildTemplate({ id, type: "Vanilla", version: "1.21.11", loader: null, installer: null, map: false, memory: 2, cpu: null, port: 25565 }, { project, timeZone: "UTC" });
    return { Id: `${project.length}${id.length}`.padEnd(64, "a"), Name: `/${project}-mc-${id}`, Names: [`/${project}-mc-${id}`], Labels: { ...container.Labels, ...labels }, Config: { Labels: { ...container.Labels, ...labels } }, HostConfig: {}, State: "exited" };
  };
  const boxes = [named("specula", "never"), named("other", "never-too"), named("other", "foreign", { "specula.project": "specula" })];
  const docker = await fakeDocker(({ method, path }) => {
    if (path === "/version") return [200, { Version: "29.10.1" }];
    // As if Docker's own filter did nothing.
    if (path === "/containers/json") return [200, boxes];
    const box = boxes.find(({ Id, Name }) => [Id, Name.slice(1)].includes(path.split("/")[2]));
    if (method === "DELETE" && box) return boxes.splice(boxes.indexOf(box), 1), [204];
    return box ? [200, { ...box, State: { Running: false, StartedAt: "2026-12-28T10:00:00Z", FinishedAt: "2026-12-28T11:00:00Z", ExitCode: 0 } }] : [404, { message: "no" }];
  });
  const socket = testSocket();
  const { server } = createHelper({ project: "specula", timeZone: "UTC", ports: { from: 25565, to: 25599 }, socket: socket.path, dockerSocket: docker.path }, () => {});
  await new Promise<void>((resolve) => server.listen(socket.path, resolve));
  onTestFinished(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    socket.remove();
    await docker.close();
  });
  const { parts, said, log } = await filled(null, { helper: openDockerHelper(socket.path) });
  await parts.control.begin();
  expect(boxes.map(({ Name }) => Name)).toEqual(["/other-mc-never-too", "/other-mc-foreign"]);
  expect(docker.changes()).toHaveLength(1);
  expect([said.length, log()]).toEqual([1, [GONE("never")]]);
});
