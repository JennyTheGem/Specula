import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createSample } from "./sample";
import { CALM, WAITS } from "./sampleCrash";
import { createSampleDev } from "./sampleDev";

const BOOT = 5000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  localStorage.setItem("specula-sample-session", JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const { api, hands } = createSample();
  const get = () => hands.servers().find(({ id }) => id === "survival")!;
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  return {
    api, hands, get, wait,
    crash: () => hands.change("survival", { state: "crashed", since: Date.now(), online: [] }),
    left: () => get().nextTryAt && get().nextTryAt! - Date.now(),
    kinds: async () => (await api.activity({ server: "survival" })).entries.map(({ kind }) => kind).slice(0, 3),
  };
}

test("a crashed server starts again after 10, 30 and 60 seconds, the fourth time it stays down", async () => {
  const { crash, get, left, wait, kinds } = setup();
  for (const ms of WAITS) {
    crash();
    expect(left()).toBe(ms);
    await wait(ms - 1);
    expect(get().state).toBe("crashed");
    await wait(1);
    expect(get()).toMatchObject({ state: "starting", nextTryAt: null });
    await wait(BOOT);
    expect(get().state).toBe("online");
    expect((await kinds())[0]).toBe("crashed");
  }
  crash();
  expect([left(), await kinds()]).toEqual([null, ["staysDown", "crashed", expect.any(String)]]);
  await wait(5 * 60_000);
  expect(get().state).toBe("crashed");
});

test("10 minutes online end the count, and so does a start by someone", async () => {
  const { api, crash, left, wait, get } = setup();
  crash();
  await wait(WAITS[0] + BOOT);
  crash();
  expect(left()).toBe(WAITS[1]);
  await wait(WAITS[1] + BOOT + CALM);
  crash();
  expect(left()).toBe(WAITS[0]);
  await wait(WAITS[0] + BOOT);
  crash();
  expect(left()).toBe(WAITS[1]);
  void api.start("survival");
  expect(get()).toMatchObject({ state: "starting", nextTryAt: null });
  await wait(BOOT);
  crash();
  expect(left()).toBe(WAITS[0]);
});

test("a stop, the switch and its place in the settings each end the wait, it stays crashed, and on brings nothing back", async () => {
  const ways = [
    ["stopped", (api) => api.stop("survival")],
    ["crashRestart", (api) => api.setRestartAfterCrash("survival", false)],
    ["crashRestart", (api) => api.saveSettings("survival", { general: { restartAfterCrash: false } })],
  ] as const satisfies [string, (api: ReturnType<typeof setup>["api"]) => Promise<unknown>][];
  for (const [kind, way] of ways) {
    const { api, crash, get, wait, kinds } = setup();
    crash();
    const { since } = get();
    void way(api);
    await wait(500);
    expect([(await kinds())[0], get()]).toMatchObject([kind, { state: "crashed", nextTryAt: null, since }]);
    await api.setRestartAfterCrash("survival", true);
    await api.stop("survival");
    await wait(2 * 60_000);
    expect([(await kinds())[0], get().state]).toEqual([kind === "stopped" ? "stopped" : "crashRestart", "crashed"]);
  }
});

test.each([
  ["a stop", (api) => api.stop("survival")],
  ["the switch", (api) => api.setRestartAfterCrash("survival", false)],
  ["nobody", async () => {}],
] as const satisfies [string, (api: ReturnType<typeof setup>["api"]) => Promise<void>][])("a try that is held back by a backup, ended by %s", async (who, end) => {
  const { api, crash, get, left, wait } = setup();
  crash();
  await wait(WAITS[0] - 500);
  void api.createBackup("survival");
  await wait(700);
  expect([get().backingUp, get().state, left()]).toEqual([true, "crashed", -200]);
  await end(api);
  await wait(30_000);
  expect([get().backingUp, get().state, left()]).toEqual([false, who === "nobody" ? "online" : "crashed", null]);
});

test("with the switch off nothing is waited for, and a removed server or an ended sample starts nothing", async () => {
  const { api, hands, crash, get, left, wait, kinds } = setup();
  await api.setRestartAfterCrash("survival", false);
  crash();
  expect([left(), (await kinds())[0]]).toEqual([null, "crashed"]);
  hands.change("creative", { state: "online" });
  hands.change("creative", { state: "crashed" });
  await api.removeServer("creative");
  await wait(60_000);
  expect(hands.servers().some(({ id }) => id === "creative")).toBe(false);
  await api.setRestartAfterCrash("survival", true);
  hands.change("survival", { state: "online" });
  crash();
  hands.end();
  await wait(60_000);
  expect(get().state).toBe("crashed");
});

test("the dev tools crash one for good", () => {
  const { dev } = createSampleDev();
  const get = () => dev.servers().find(({ id }) => id === "survival")!;
  const { when, run } = dev.triggers.staysDown;
  // With the switch off there are no tries.
  expect([when(get()), when({ ...get(), restartAfterCrash: false })]).toEqual([true, false]);
  run(get());
  expect(get()).toMatchObject({ state: "crashed", restartAfterCrash: true, nextTryAt: null });
});

test("the dev tools let one run out of memory: it says so until someone starts it, also after a try of its own", async () => {
  const { api, dev } = createSampleDev();
  const logs: string[] = [];
  api.connect((event) => void (event.type === "log" && event.serverId === "survival" && logs.push(...event.lines.map(({ level }) => level))));
  const get = () => dev.servers().find(({ id }) => id === "survival")!;
  logs.length = 0;
  const now = () => [get().state, get().trouble, get().nextTryAt !== null];
  const { outOfMemory, crash } = dev.triggers;

  outOfMemory.run(get());
  expect([now(), outOfMemory.when(get()), logs]).toEqual([["crashed", "outOfMemory", true], false, ["warn"]]);
  await vi.advanceTimersByTimeAsync(WAITS[0] + BOOT);
  expect(now()).toEqual(["online", "outOfMemory", false]);
  void api.restart("survival");
  await vi.advanceTimersByTimeAsync(2 * BOOT);
  expect(now()).toEqual(["online", null, false]);

  await api.setRestartAfterCrash("survival", false);
  outOfMemory.run(get());
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(now()).toEqual(["crashed", "outOfMemory", false]);
  void api.start("survival");
  await vi.advanceTimersByTimeAsync(BOOT);
  expect(now()).toEqual(["online", null, false]);
  outOfMemory.run(get());
  dev.triggers.online.run(get());
  await vi.advanceTimersByTimeAsync(BOOT);
  crash.run(get());
  expect(now()).toEqual(["crashed", null, false]);
});

test.each(["after it ran out", "before, while it ran"])("with more memory it starts again and no longer says it ran out: saved %s", async (when) => {
  const { api, dev } = createSampleDev();
  const get = () => dev.servers().find(({ id }) => id === "survival")!;
  const { limit } = get().memory;
  const save = async (memory: number) => {
    void api.saveSettings("survival", { general: { memory } });
    await vi.advanceTimersByTimeAsync(400);
  };

  if (when.startsWith("before")) await save(limit + 2);
  dev.triggers.outOfMemory.run(get());
  if (when.startsWith("after")) await save(limit + 2);
  expect(get()).toMatchObject({ state: "crashed", trouble: "outOfMemory" });
  await vi.advanceTimersByTimeAsync(WAITS[0] + BOOT);
  expect(get()).toMatchObject({ state: "online", trouble: null, memory: { limit: limit + 2 } });

  // Less than it had is no help.
  dev.triggers.outOfMemory.run(get());
  await save(limit);
  await vi.advanceTimersByTimeAsync(WAITS[1] + BOOT);
  expect(get()).toMatchObject({ state: "online", trouble: "outOfMemory", memory: { limit } });
});
