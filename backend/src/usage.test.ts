import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { Server, ServerEvent } from "../../shared/server.ts";
import { LOOK } from "./live.ts";
import { POWER, powered } from "./testPower.ts";
import { MISSES } from "./usage.ts";

beforeEach(() => void vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }));
afterEach(() => void vi.useRealTimers());
const GB = 2 ** 30;
/** The monotonic clock of all parts here. */
let now = 0;
const steady = () => now;
const pass = (ms: number) => {
  now += ms;
  vi.advanceTimersByTime(ms);
};
/** Whatever is under way arrives. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const look = async (times = 1) => {
  for (let n = 0; n < times; n++) {
    pass(LOOK);
    await settle();
  }
};
type Page = { heard(): object[] };
const numbers = (page: Page, id = "survival") => (page.heard() as ServerEvent[]).flatMap((event) => (event.type === "usage" && event.serverId === id ? [[event.memory, event.cpu]] : []));
const lastServer = (page: Page, id = "survival"): Server => (page.heard() as ServerEvent[]).flatMap((event) => (event.type === "server" && event.server.id === id ? [event.server] : [])).at(-1)!;
const shown = (page: Page) => [lastServer(page).state, lastServer(page).memory.used, lastServer(page).cpu];

/** Both servers run, and nobody looks. */
async function open() {
  const all = await powered({ steady, containers: { survival: true, creative: true } });
  onTestFinished(() => all.parts.live.close());
  all.parts.db.exec("UPDATE servers SET state = 'online'");
  const hear = async (name: string) => (await all.as(name)).listen();
  return { ...all, hear };
}

test("nobody looks: Docker is not asked. A page that opens hears soon, then every 5 seconds what changed, and the next page finds the numbers", async () => {
  const { docker, hear, parts, ran, log } = await open();
  await look(3);
  parts.live.look();
  expect(docker.measured).toEqual([]);
  const first = await hear("jonas");
  await settle();
  expect([docker.measured, shown(first), numbers(first)]).toEqual([["survival"], ["online", 0, 0], [[1.3, 12]]]);
  await look();
  expect([docker.measured.length, numbers(first).length]).toEqual([2, 1]);
  Object.assign(docker.uses, { memory: 4.06 * GB, cpu: 0.4 });
  await look();
  expect(numbers(first)).toEqual([[1.3, 12], [4.1, 0]]);
  const second = await hear("mira");
  expect(shown(second)).toEqual(["online", 4.1, 0]);
  await settle();
  const asked = docker.measured.length;
  parts.live.close();
  await look(3);
  parts.live.look();
  expect([docker.measured.length, ran, log()]).toEqual([asked, [], []]);
});

test("only servers that someone with an open page can see are measured, and nobody hears of another one", async () => {
  const { docker, hear, parts } = await open();
  const jonas = await hear("jonas");
  await look(2);
  expect(new Set(docker.measured)).toEqual(new Set(["survival"]));
  const adam = await hear("adam");
  await settle();
  expect(docker.measured.slice(-2)).toEqual(["survival", "creative"]);
  expect([numbers(adam, "creative"), numbers(jonas, "creative")]).toEqual([[[1.3, 12]], []]);
  parts.db.exec("DELETE FROM roles");
  Object.assign(docker.uses, { cpu: 50 });
  await look();
  expect([numbers(adam), numbers(jonas)]).toEqual([[[1.3, 50]], [[1.3, 12]]]);
});

test("numbers from before nobody looked are gone for the next page, also when Docker is silent then. Within 15 seconds it still finds them", async () => {
  const { docker, as, hear } = await open();
  const come = async () => {
    const page = await as("adam");
    const stream = await page.listen();
    return { ...stream, leave: () => page.send("DELETE", "/api/session") };
  };
  const first = await come();
  await settle();
  await first.leave();
  pass(MISSES * LOOK);
  expect(docker.measured).toHaveLength(2);
  const second = await come();
  expect(shown(second)).toEqual(["online", 1.3, 12]);
  await settle();
  await second.leave();
  docker.fail("stats", "docker");
  pass(MISSES * LOOK + 1);
  const third = await come();
  expect([shown(third), lastServer(third, "creative").memory.used]).toEqual([["online", 0, 0], 0]);
  // One that nobody with an open page can see is forgotten while another one is measured.
  docker.fail("stats", null);
  await look();
  expect(numbers(third, "creative").at(-1)).toEqual([1.3, 12]);
  await hear("jonas");
  await third.leave();
  await look(MISSES + 1);
  docker.fail("stats creative", "docker");
  const fourth = await come();
  expect([shown(fourth), lastServer(fourth, "creative").memory.used, lastServer(fourth, "creative").cpu]).toEqual([["online", 1.3, 12], 0, 0]);
});

test("a crash takes the numbers at once, and a late answer does not bring them back", async () => {
  const { docker, as, until } = await powered({ steady });
  const admin = await as("adam");
  expect((await admin.send(...POWER("start"))).statusCode).toBeLessThan(300);
  await until("online");
  const page = await admin.listen();
  await settle();
  expect(numbers(page)).toEqual([[1.3, 12]]);
  docker.uses.cpu = 99;
  const late = docker.hold("stats");
  await look();
  docker.end("survival", 1);
  await until("crashed");
  late();
  await settle();
  expect([shown(page), numbers(page).length]).toEqual([["crashed", 0, 0], 1]);
});

test("one that hangs is never asked twice at once, loses its numbers after a few looks, and is not in the way of the other one", async () => {
  const { docker, hear, parts } = await open();
  const adam = await hear("adam");
  await settle();
  docker.measured.length = 0;
  const go = docker.hold("stats");
  await look();
  // A new password looks at the streams too, off the rhythm: that is no miss.
  for (let n = 0; n <= MISSES; n++) parts.live.look();
  await hear("olivia");
  await look(MISSES - 1);
  expect([docker.measured, numbers(adam)]).toEqual([["survival", "creative"], [[1.3, 12]]]);
  await look();
  expect([docker.measured.length, numbers(adam)]).toEqual([2, [[1.3, 12], [0, 0]]]);
  go();
  await settle();
  expect(numbers(adam)).toEqual([[1.3, 12], [0, 0], [1.3, 12]]);
  docker.fail("stats survival", "docker");
  await look(MISSES);
  expect(numbers(adam)).toHaveLength(3);
  await look();
  expect([numbers(adam).at(-1), numbers(adam, "creative").at(-1)]).toEqual([[0, 0], [1.3, 12]]);
  docker.fail("stats survival", null);
  await look();
  expect(numbers(adam).at(-1)).toEqual([1.3, 12]);
});

test("a server event between the last answer and a late, equal one shows 0, and that answer still brings the numbers back", async () => {
  const { docker, hear, parts } = await open();
  const jonas = await hear("jonas");
  await settle();
  const go = docker.hold("stats");
  await look();
  now += MISSES * LOOK;
  parts.live.send({ type: "server", server: { ...lastServer(jonas), name: "Survival 2" } });
  expect(shown(jonas)).toEqual(["online", 0, 0]);
  go();
  await settle();
  expect(numbers(jonas)).toEqual([[1.3, 12], [1.3, 12]]);
});

test("a stop takes the numbers at once, a late answer brings them back neither then nor after a restart", async () => {
  const { docker, as, until } = await powered({ steady });
  const admin = await as("adam");
  const power = async (action: string, state: string) => {
    expect((await admin.send(...POWER(action))).statusCode).toBeLessThan(300);
    await until(state);
  };
  await power("start", "online");
  const page = await admin.listen();
  await settle();
  expect(numbers(page)).toEqual([[1.3, 12]]);
  let late = docker.hold("stats");
  await look();
  let stops = docker.hold("stop");
  await power("stop", "stopping");
  expect(shown(page)).toEqual(["stopping", 0, 0]);
  stops();
  await until("offline");
  late();
  await settle();
  expect([shown(page), numbers(page).length]).toEqual([["offline", 0, 0], 1]);

  await power("start", "online");
  await look();
  expect(numbers(page)).toHaveLength(2);
  docker.uses.cpu = 99;
  late = docker.hold("stats");
  await look();
  docker.uses.cpu = 30;
  const asked = docker.measured.length;
  stops = docker.hold("stop");
  await power("restart", "stopping");
  stops();
  await until("online");
  await look();
  expect([shown(page), docker.measured.length, numbers(page).length]).toEqual([["online", 0, 0], asked, 2]);
  late();
  await settle();
  expect(numbers(page)).toHaveLength(2);
  await look();
  expect(numbers(page).slice(2)).toEqual([[1.3, 30]]);
  const all = (page.heard() as ServerEvent[]).flatMap((event) => (event.type === "server" && event.server.state !== "online" ? [event.server.memory.used] : []));
  expect(new Set(all)).toEqual(new Set([0]));
});
