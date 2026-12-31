import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CONFIRMED } from "./auth/sessions.ts";
import type { ServerState } from "./docker/helper.ts";
import { DockerError, type DockerProblem } from "./dockerHelper.ts";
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
  const all = await filledApp({ clock: () => time, steady: () => time, config: { dataDir: testFolder() }, docker: { helper: docker?.helper ?? null, say: (line) => void said.push(line), ...more } });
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
    log: () => db.prepare("SELECT kind, name, server, serverName FROM activity WHERE kind <> 'signIn' ORDER BY id").raw().all(),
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
