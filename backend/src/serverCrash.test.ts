import { expect, test, vi } from "vitest";
import { changes, FULL, PATIENT, POWER, powered, QUICK, states } from "./testPower.ts";

const CRASH = { waits: [200, 200, 200], calm: 60_000 };
/** So long that the test does something meanwhile. */
const SLOW = { waits: [60_000, 60_000, 60_000], calm: 60_000 };
const SWITCH = ["PUT", "/api/servers/survival/restartAfterCrash"] as const;
const nap = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The filled app with short waits after a crash, longer than until() takes to see it. saved: [state, shouldRun, crashTries, whether it waits]. */
async function crashing({ crash = CRASH, docker: more = {}, ...given }: { crash?: typeof CRASH } & NonNullable<Parameters<typeof powered>[0]> = {}) {
  const all = await powered({ ...given, docker: { crash, ...more } });
  const { docker, parts, as, until } = all;
  const page = await as("adam");
  const read = (id: string) => parts.db.prepare<[string], [string, number, number, number | null]>("SELECT state, shouldRun, crashTries, nextTryAt FROM servers WHERE id = ?").raw().get(id)!;
  const saved = (id = "survival") => read(id).map((value, i) => (i === 3 ? value !== null : value));
  const starts = (id = "survival") => docker.asked.filter((call) => call === `start ${id}`).length;
  return {
    ...all, page, saved, starts,
    due: () => read("survival")[3]!,
    /** Each start from now on ends at once. */
    endsAtOnce(exitCode = 1) {
      const { start } = docker.helper;
      docker.helper.start = async (id) => (await start(id), docker.end(id, exitCode));
    },
    /** It starts, is up, and crashes. */
    async crashed() {
      await page.call(...POWER("start"));
      await until("online");
      docker.end("survival", 1);
      await until("crashed");
    },
  };
}

test("a server from before has the switch on, and whoever manages it turns it off and on", async () => {
  const { page, as, parts, log, docker } = await crashing();
  const [jonas, mira] = [await as("jonas"), await as("mira")];
  const [stream, hers] = [await jonas.listen(), await page.listen()];
  const shown = () => stream.heard().flatMap((event) => ("server" in event ? [event.server.restartAfterCrash] : []));
  for (const other of [jonas, mira]) expect(await other.call(...SWITCH, { on: false })).toEqual([403, { error: "forbidden" }]);
  for (const wrong of [{}, { on: "no" }, { on: 0 }, { on: null }, { on: false, more: 1 }, []]) expect([wrong, ...(await page.call(...SWITCH, wrong))]).toEqual([wrong, 400, { error: "invalid" }]);
  expect(await page.call("PUT", "/api/servers/old/restartAfterCrash", { on: false })).toEqual([404, { error: "unknown" }]);
  for (const on of [false, false, true, true]) expect(await page.call(...SWITCH, { on })).toEqual([204, ""]);
  // The same once more changes nothing and is no entry.
  expect([shown(), log(), docker.asked]).toEqual([[true, false, true], ['crashRestart adam {"on":false}', 'crashRestart adam {"on":true}'], []]);
  const settings = ({ type }: { type: string }) => type === "settings";
  expect([hers.heard().filter(settings), stream.heard().filter(settings)]).toEqual([Array(2).fill({ type: "settings", serverId: "survival" }), []]);
  parts.live.close();
});

test.each([0, 1])("a server that crashes with %i is started three more times, then it stays down, with one entry at each end", async (exitCode) => {
  const { page, docker, until, saved, starts, log, parts, as } = await crashing();
  const stream = await (await as("jonas")).listen();
  await page.call(...POWER("start"));
  for (let tries = 0; tries <= 3; tries++) {
    await until("online");
    expect([starts(), saved()]).toEqual([tries + 1, ["online", 1, tries, false]]);
    docker.end("survival", exitCode);
    await until("crashed");
    expect(log()).toEqual(["started adam", "crashed server", ...(tries === 3 ? ["staysDown server"] : [])]);
  }
  await nap(350);
  expect([starts(), saved()]).toEqual([4, ["crashed", 0, 0, false]]);
  const shown = states(stream.heard()).map(([state]) => state);
  expect(shown).toEqual(["offline", ...Array(4).fill(["starting", "online", "crashed"]).flat()]);
  // Start gives it all tries again.
  await page.call(...POWER("start"));
  await until("online");
  docker.end("survival", exitCode);
  await until("crashed");
  expect(saved()).toEqual(["crashed", 1, 0, true]);
  parts.live.close();
});

test.each([0, 1])("one that never comes up and ends with %i is tried three more times too", async (exitCode) => {
  const { page, endsAtOnce, saved, starts, log } = await crashing({ silent: true });
  endsAtOnce(exitCode);
  await page.call(...POWER("start"));
  await expect.poll(() => log().at(-1)).toBe("staysDown server");
  await nap(350);
  expect([starts(), saved(), log()]).toEqual([4, ["crashed", 0, 0, false], ["startFailed adam", "staysDown server"]]);
});

test("a server that ran out of memory says so to everyone who sees it, also while it starts again and runs, until someone restarts it", async () => {
  const { page, as, docker, until, now, log, again, parts } = await crashing();
  const stream = await (await as("jonas")).listen();
  await page.call(...POWER("start"));
  await until("online");
  docker.end("survival", 137, true);
  await until("crashed");
  await until("online");
  expect(states(stream.heard())).toEqual([["offline", null], ["starting", null], ["online", null], ["crashed", "outOfMemory"], ["starting", "outOfMemory"], ["online", "outOfMemory"]]);
  expect(log()).toEqual(["started adam", "crashed server"]);
  parts.live.close();
  // A start of Specula is nobody who did something about it.
  const next = await again();
  await next.control.begin();
  await until("online");
  expect(now()).toEqual(["online", 1, "outOfMemory"]);
  next.control.power("survival", "restart", () => ({ id: "x", name: "adam" }) as never);
  await until("online");
  expect(now()).toEqual(["online", 1, null]);
});

test("one that runs out of memory while it starts is tried again too, then stays down with the reason, and another crash has none", async () => {
  const { page, docker, log, now, starts, until, mute } = await crashing({ silent: true });
  const { start } = docker.helper;
  docker.helper.start = async (id) => (await start(id), docker.end(id, 137, true));
  await page.call(...POWER("start"));
  await expect.poll(() => log().at(-1)).toBe("staysDown server");
  expect([now(), starts(), log()]).toEqual([["crashed", 0, "outOfMemory"], 4, ["startFailed adam", "staysDown server"]]);
  docker.helper.start = start;
  mute.on = false;
  await page.call(...POWER("start"));
  expect(now()[2]).toBeNull();
  await until("online");
  docker.end("survival", 1);
  await until("crashed");
  expect(now()[2]).toBeNull();
});

test("as long as it has not started again with more than it ran out of, whatever is saved keeps the message", async () => {
  const { page, docker, until, now, parts, again } = await crashing({ crash: SLOW });
  await page.call(...POWER("start"));
  await until("online");
  docker.end("survival", 137, true);
  await until("crashed");
  const save = async (general: object) => {
    expect((await page.call("PATCH", "/api/servers/survival/settings", { general }))[0]).toBe(200);
    return now()[2];
  };
  for (const general of [{ memory: 4 }, { cpu: 1 }, { memory: 2 }, { memory: 3 }, { memory: 6 }, { memory: 3 }]) expect([general, await save(general)]).toEqual([general, "outOfMemory"]);
  // Specula starts again and the wait is over: less than the 4 it ran out of is no help.
  parts.db.exec("UPDATE servers SET nextTryAt = 5");
  await (await again()).control.begin();
  await until("online");
  expect([docker.made.get("survival")!.memory, now()[2]]).toEqual([3, "outOfMemory"]);
});

test("one that had more memory saved already when it ran out of the old one asks for no more once it has it", async () => {
  const { page, as, docker, until, now, parts } = await crashing();
  await page.call(...POWER("start"));
  await until("online");
  await page.call("PATCH", "/api/servers/survival/settings", { general: { memory: 6 } });
  const stream = await (await as("jonas")).listen();
  docker.end("survival", 137, true);
  await until("crashed");
  await until("online");
  expect([docker.made.get("survival")!.memory, now()[2]]).toEqual([6, null]);
  await expect.poll(() => states(stream.heard())).toEqual([["online", null], ["crashed", "outOfMemory"], ["starting", "outOfMemory"], ["starting", null], ["online", null]]);
  parts.live.close();
});

test.each([[4, "outOfMemory"], [6, null]])("one that ran out of its 4 GB while Specula was off, with %i saved by now, says after its start: %s", async (memory, trouble) => {
  const { page, docker, parts, again, until, now, log } = await crashing();
  await page.call(...POWER("start"));
  await until("online");
  parts.control.close();
  docker.end("survival", 137, true);
  parts.db.exec(`UPDATE servers SET memory = ${memory} WHERE id = 'survival'`);
  await (await again()).control.begin();
  await until("online");
  expect([now(), log()]).toEqual([["online", 1, trouble], ["started adam", "started server"]]);
});

test.each(["crash", "stop"])("when the system took another process for memory and the server ran on, a later %s is not about memory", async (how) => {
  const { page, docker, until, now } = await crashing();
  await page.call(...POWER("start"));
  await until("online");
  docker.says.set("survival", { exitCode: null, outOfMemory: true });
  await nap(150);
  docker.stops.set("survival", 137);
  if (how === "crash") docker.end("survival", 137, true);
  else await page.call(...POWER("stop"));
  await until(how === "crash" ? "crashed" : "offline");
  expect(now()[2]).toBe(how === "crash" ? null : "unclean");
  if (how === "stop") return;
  // The next try finds the same container.
  await until("online");
  expect(now()[2]).toBeNull();
});

test("once the system took something for memory it is looked at often, for half of a usual look", async () => {
  const { page, docker, until, parts } = await crashing({ docker: { watch: { ...QUICK.watch, look: 1000 } } });
  await page.call(...POWER("start"));
  await until("online");
  const looks = () => docker.asked.filter((call) => call === "state survival").length;
  docker.says.set("survival", { exitCode: null, outOfMemory: true });
  const before = looks();
  await expect.poll(looks, { timeout: 4000 }).toBeGreaterThan(before + 8);
  await nap(600);
  const after = looks();
  await nap(300);
  expect(looks() - after).toBeLessThan(3);
  parts.live.close();
});

test.each([0, 137])("one that ended with %i while Specula was off says that it ran out of memory only when it was not clean", async (exitCode) => {
  const { page, docker, parts, again, until, now } = await crashing();
  await page.call(...POWER("start"));
  await until("online");
  parts.control.close();
  docker.end("survival", exitCode, true);
  await (await again()).control.begin();
  await until("online");
  expect(now()[2]).toBe(exitCode ? "outOfMemory" : null);
});

test("a try that Docker refuses counts, and says why", async () => {
  const { crashed, docker, now, starts, log, until } = await crashing();
  const went = crashed();
  await until("online");
  docker.fail("start survival", "port");
  await went;
  await expect.poll(() => log().at(-1)).toBe("staysDown server");
  await nap(350);
  expect([now(), starts(), log()]).toEqual([["crashed", 0, "portTaken"], 4, ["started adam", "crashed server", "staysDown server"]]);
});

test("the waits are 10, 30 and 60 seconds", async () => {
  const { crashed, parts, due, until, docker, page } = await crashing({ docker: { crash: undefined } });
  const wait = () => due() - (parts.db.prepare("SELECT stateSince FROM servers WHERE id = 'survival'").pluck().get() as number);
  await crashed();
  const found = [wait()];
  for (const tries of [1, 2]) {
    await page.call(...POWER("start"));
    await until("online");
    parts.db.exec(`UPDATE servers SET crashTries = ${tries} WHERE id = 'survival'`);
    docker.end("survival", 1);
    await until("crashed");
    found.push(wait());
  }
  // Written in the same change, a moment apart.
  expect(found.map((ms) => Math.round(ms / 100) / 10)).toEqual([10, 30, 60]);
});

test("once it was online long enough the next crash is a first one again", async () => {
  const { crashed, docker, until, saved, log } = await crashing({ crash: { ...CRASH, calm: 400 } });
  await crashed();
  await until("online");
  expect(saved()).toEqual(["online", 1, 1, false]);
  await expect.poll(() => saved()).toEqual(["online", 1, 0, false]);
  docker.end("survival", 1);
  await until("crashed");
  expect([saved(), log()]).toEqual([["crashed", 1, 0, true], ["started adam", "crashed server", "crashed server"]]);
});

test("a restart of Specula gives no try for free: the wait goes on, and the count too", async () => {
  const { crashed, again, docker, until, saved, starts, log, due } = await crashing({ crash: { ...CRASH, waits: [400, 200, 200] } });
  await crashed();
  const [at, before] = [due(), saved()];
  await nap(100);
  await (await again()).control.begin();
  expect([saved(), due(), starts(), log()]).toEqual([before, at, 0, ["started adam", "crashed server"]]);
  await until("online");
  expect(Date.now()).toBeGreaterThanOrEqual(at - 20);
  expect([saved(), starts()]).toEqual([["online", 1, 1, false], 1]);
  // In the middle of the count too, without a start and without an entry.
  await (await again()).control.begin();
  await until("online");
  expect([saved(), changes(docker), log()]).toEqual([["online", 1, 1, false], [], ["started adam", "crashed server"]]);
  for (let tries = 1; tries <= 3; tries++) {
    await until("online");
    docker.end("survival", 1);
    await until("crashed");
  }
  expect([saved(), log().at(-1)]).toEqual([["crashed", 0, 0, false], "staysDown server"]);
  await (await again()).control.begin();
  await nap(350);
  expect([saved()[0], starts()]).toEqual(["crashed", 0]);
});

test("a clock that was set back makes no wait longer, and one that is over by then is started at once", async () => {
  const { crashed, again, until, parts, starts, due } = await crashing({ crash: { ...CRASH, waits: [300, 300, 300] } });
  await crashed();
  parts.db.exec("UPDATE servers SET nextTryAt = nextTryAt + 86400000 WHERE id = 'survival'");
  const begun = Date.now();
  const next = await again();
  const send = vi.spyOn(next.live, "send");
  await next.control.begin();
  expect(starts()).toBe(0);
  // The pages count down to the same time.
  const told = send.mock.calls.flatMap(([event]) => ("server" in event ? [event.server.nextTryAt] : []));
  expect(told).toEqual([due()]);
  expect(due() - begun).toBeLessThan(5000);
  await until("online");
  expect(Date.now() - begun).toBeLessThan(5000);

  const other = await crashing({ crash: SLOW });
  await other.crashed();
  other.parts.db.exec("UPDATE servers SET nextTryAt = 5 WHERE id = 'survival'");
  await (await other.again()).control.begin();
  await other.until("online");
  expect(other.saved()).toEqual(["online", 1, 1, false]);
});

test("after a start of the machine those whose wait is over take their turn", async () => {
  const { again, docker, parts, until } = await crashing({ crash: SLOW, containers: { survival: false, creative: false }, docker: PATIENT });
  parts.db.exec("UPDATE servers SET state = 'crashed', shouldRun = 1, nextTryAt = 5");
  const next = await again();
  const go = docker.hold("start");
  void next.control.begin();
  await expect.poll(() => docker.asked).toContain("start survival");
  await nap(60);
  expect(docker.asked).not.toContain("start creative");
  go();
  await until("online", "creative");
});

test("a stop, the switch and a removal each end the wait for good", async () => {
  type Call = Parameters<Awaited<ReturnType<typeof crashing>>["page"]["call"]>;
  const ways: [Call, string, unknown[] | null][] = [
    [[...POWER("stop")], "stopped adam", ["crashed", 0, 0, false]],
    [[...SWITCH, { on: false }], 'crashRestart adam {"on":false}', ["crashed", 0, 0, false]],
    [["DELETE", "/api/servers/survival"], "serverRemoved adam", null],
  ];
  for (const [what, entry, after] of ways) {
    const { crashed, page, saved, starts, log, again } = await crashing({ crash: { ...CRASH, waits: [250] } });
    await crashed();
    expect(saved()).toEqual(["crashed", 1, 0, true]);
    expect((await page.call(...what))[0]).toBeLessThan(300);
    await nap(400);
    expect([entry, starts(), log().at(-1)]).toEqual([entry, 1, entry]);
    if (after) expect(saved()).toEqual(after);
    await (await again()).control.begin();
    await nap(50);
    expect([entry, starts()]).toEqual([entry, 0]);
  }
});

test("the switch back on brings nothing back that stays down, and off in the middle of a try ends what comes after it", async () => {
  const { crashed, page, saved, starts, docker, until, log } = await crashing();
  await crashed();
  await until("online");
  await page.call(...SWITCH, { on: false });
  expect(saved()).toEqual(["online", 1, 0, false]);
  docker.end("survival", 1);
  await until("crashed");
  expect(saved()).toEqual(["crashed", 0, 0, false]);
  await page.call(...SWITCH, { on: true });
  await nap(350);
  expect([saved(), starts(), log().slice(-3)]).toEqual([["crashed", 0, 0, false], 2, ['crashRestart adam {"on":false}', "crashed server", 'crashRestart adam {"on":true}']]);
});

test("every page with the server hears when the next try comes, and when nothing is waited for any more", async () => {
  const { crashed, page, as, due, until, docker, parts, log } = await crashing({ crash: SLOW });
  const streams = [await (await as("jonas")).listen(), await page.listen()];
  const told = () => streams.map((stream) => stream.heard().flatMap((event) => ("server" in event && event.server.id === "survival" ? [event.server.nextTryAt] : [])).at(-1));
  const ways = [() => page.call(...POWER("stop")), () => page.call(...SWITCH, { on: false }), () => page.call(...POWER("start"))];
  for (const way of ways) {
    await page.call(...SWITCH, { on: true });
    await crashed();
    expect(told()).toEqual([due(), due()]);
    expect(due()).toBeGreaterThan(Date.now());
    // Someone who opens the page in the middle of it gets it too.
    const late = await (await as("jonas")).listen();
    expect(late.heard()).toContainEqual(expect.objectContaining({ server: expect.objectContaining({ id: "survival", nextTryAt: due() }) }));
    await way();
    expect(told()).toEqual([null, null]);
  }
  await until("online");
  parts.db.exec("UPDATE servers SET crashTries = 3 WHERE id = 'survival'");
  docker.end("survival", 1);
  await until("crashed");
  expect([told(), log().at(-1)]).toEqual([[null, null], "staysDown server"]);
  // jonas has nothing to do with this one.
  await page.call(...POWER("start", "creative"));
  await until("online", "creative");
  docker.end("creative", 1);
  await until("crashed", "creative");
  const creative = streams.map((stream) => stream.heard().some((event) => "server" in event && event.server.id === "creative" && event.server.nextTryAt !== null));
  expect(creative).toEqual([false, true]);
  parts.live.close();
});

test.each(["start", "restart"])("a %s during the wait starts it at once, and the old wait does nothing any more", async (action) => {
  const { crashed, page, saved, starts, until, log } = await crashing({ crash: { ...CRASH, waits: [250] } });
  await crashed();
  expect(await page.call(...POWER(action))).toEqual([200, { state: "starting" }]);
  await until("online");
  expect([saved(), log().at(-1)]).toEqual([["online", 1, 0, false], "started adam"]);
  await nap(350);
  expect([saved(), starts()]).toEqual([["online", 1, 0, false], 2]);
});

test("what someone saves during the wait counts for the try", async () => {
  const { crashed, page, docker, parts, until, file } = await crashing({ crash: { ...CRASH, waits: [250] } });
  await crashed();
  expect((await page.call("PATCH", "/api/servers/survival/settings", { game: { maxPlayers: 7 } }))[0]).toBe(200);
  parts.db.exec("UPDATE servers SET memory = 6 WHERE id = 'survival'");
  await until("online");
  expect([docker.made.get("survival")!.memory, file("server.properties").includes("max-players=7\n")]).toEqual([6, true]);
});

test("two servers that crash at once each have their own tries", async () => {
  const { page, docker, until, saved, starts, log } = await crashing();
  for (const id of ["survival", "creative"]) await page.call(...POWER("start", id));
  for (const id of ["survival", "creative"]) await until("online", id);
  docker.end("survival", 1);
  docker.end("creative", 1);
  await expect.poll(() => [saved(), saved("creative")]).toEqual(Array(2).fill(["online", 1, 1, false]));
  expect([starts(), starts("creative"), log().filter((line) => line === "crashed server").length]).toEqual([2, 2, 2]);
});

test("while Docker does not answer a try waits, and the server can still be stopped", async () => {
  const { crashed, page, docker, until, saved, starts } = await crashing();
  await crashed();
  docker.fail("state", "late");
  await nap(350);
  expect([saved(), starts()]).toEqual([["crashed", 1, 0, true], 1]);
  docker.fail("state", null);
  await until("online");
  docker.end("survival", 1);
  await until("crashed");
  docker.fail("state", "late");
  await nap(350);
  expect(await page.call(...POWER("stop"))).toEqual([200, { state: "crashed" }]);
  docker.fail("state", null);
  await nap(100);
  expect([saved(), starts()]).toEqual([["crashed", 0, 0, false], 2]);
});

test("a try that comes while something else has the server comes right after it", async () => {
  const { crashed, docker, parts, until, starts } = await crashing({ docker: { longestLook: 5000 } });
  await crashed();
  const { state } = docker.helper;
  let go = () => {};
  docker.helper.state = async () => {
    docker.helper.state = state;
    await new Promise<void>((resolve) => (go = resolve));
    return { running: true } as never;
  };
  const removal = parts.control.remove("survival", () => ({ id: "x", name: "adam" }) as never).catch((error: Error) => error.message);
  await nap(350);
  expect(starts()).toBe(1);
  go();
  expect(await removal).toBe("running");
  await until("online");
});

test("a try that could not be written does not begin, and not at all when the switch went off meanwhile", async () => {
  const { crashed, parts, starts, saved, until } = await crashing({ docker: { again: { first: 700, longest: 700 } } });
  await crashed();
  parts.db.exec(FULL);
  await nap(350);
  expect([saved(), starts()]).toEqual([["crashed", 1, 0, true], 1]);
  parts.db.exec("DROP TRIGGER isFull");
  await until("online");
  expect(starts()).toBe(2);

  const other = await crashing({ docker: { again: { first: 700, longest: 700 } } });
  await other.crashed();
  other.parts.db.exec(FULL);
  await nap(350);
  other.parts.db.exec("DROP TRIGGER isFull");
  expect((await other.page.call(...SWITCH, { on: false }))[0]).toBe(204);
  await nap(900);
  expect([other.saved(), other.starts()]).toEqual([["crashed", 0, 0, false], 1]);
});

test.each([["stop", "offline", ["started adam", "stopped adam"]], ["restart", "online", ["started adam", "restarted adam"]]])("a server that ends by itself during a %s did not crash", async (action, state, entries) => {
  const { page, docker, until, log, saved } = await crashing();
  await page.call(...POWER("start"));
  await until("online");
  const go = docker.hold("stop");
  await page.call(...POWER(action));
  docker.end("survival", 0);
  await nap(60);
  go();
  await until(state);
  expect([log(), saved()]).toEqual([entries, [state, Number(state === "online"), 0, false]]);
});

test("nothing starts and Docker is not asked any more after Specula ended", async () => {
  const { crashed, docker, parts, starts } = await crashing();
  await crashed();
  parts.control.close();
  const asked = [...docker.asked];
  await nap(350);
  expect([starts(), docker.asked]).toEqual([1, asked]);
});
