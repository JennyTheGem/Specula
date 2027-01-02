import { expect, onTestFinished, test, vi } from "vitest";
import { asTyped, tidyCommand } from "../../shared/command.ts";
import type { LogLine, ServerEvent } from "../../shared/server.ts";
import { storeSecret } from "./secretBox.ts";
import { serverFiles } from "./serverFiles.ts";
import { KEPT } from "./serverLog.ts";
import { filledApp } from "./testAccounts.ts";
import { pretend } from "./testHelper.ts";
import { fakeRcon } from "./testRcon.ts";
import { testFolder } from "./testParts.ts";

const COMMAND = (command: string, id = "survival") => ["POST", `/api/servers/${id}/command`, { command }] as const;
const SENT = [204, ""];
const refused = (status: number, error: string) => [status, { error }];

/** What Specula sends by itself. */
const isOwn = (command: string) => /gamerule|list uuids$/.test(command);

/** Specula starts while survival runs, and talks to it over a real line. answer: what a command says. */
async function running({ answer = (command) => `did ${command}`, up = true, steady = () => 0 }: { answer?: (command: string) => string | Promise<string>; up?: boolean; steady?: () => number } = {}) {
  const game = await fakeRcon({ answer: (command) => (isOwn(command) ? "" : answer(command)) });
  onTestFinished(() => game.close());
  const docker = pretend({ survival: true }, "127.0.0.1");
  const all = await filledApp({ config: { dataDir: testFolder() }, steady, docker: { helper: docker.helper, rconPort: game.port, say() {}, tries: 1, pause: 5, again: { first: 5, longest: 20 }, watch: { soon: 5, look: 20, players: 60_000, rules: 60_000, longest: 60_000 } } });
  const { parts } = all;
  const { db, config, secrets, control, live, logs } = parts;
  onTestFinished(() => (control.close(), live.close(), logs.close()));
  await all.fill.account("nora", { roles: { survival: "admin" } });
  await serverFiles(config.dataDir, "survival").create();
  storeSecret(db, secrets, "rconPassword survival", up ? "right" : "wrong");
  db.exec("UPDATE servers SET shouldRun = 1, state = 'online', port = 25570 WHERE id = 'survival'");
  void control.begin();
  const now = () => db.prepare("SELECT state, shouldRun, trouble FROM servers WHERE id = 'survival'").raw().get();
  if (up) await expect.poll(now).toEqual(["online", 1, null]);
  return {
    ...all, docker, game, now,
    ran: () => game.ran.filter((command) => !isOwn(command)),
    texts: () => logs.tail("survival", KEPT.size).map(({ source, message }) => `${source}: ${message}`),
    lines: () => logs.tail("survival", KEPT.size),
    log: () => db.prepare("SELECT kind, name, details FROM activity WHERE kind <> 'signIn' ORDER BY id").raw().all().map((one) => (one as string[]).filter((part) => part !== "{}").join(" ")),
    as: async (name: string) => {
      const page = all.open();
      await page.signIn(name);
      return page;
    },
  };
}
const logLines = (events: ServerEvent[]) => events.flatMap((event): LogLine[] => (event.type === "log" ? event.lines : []));

test("a typed command reaches the server over the one line, and everyone with the console sees it and its answer, also after a reload", async () => {
  const { as, game, ran, texts, log } = await running({ answer: () => "There are 1 of a max of 20 players online: \u00a7aMossfox\n" });
  const [adam, nora, mira] = [await as("adam"), await as("nora"), await as("mira")];
  const [hers, theirs] = [await nora.listen(), await mira.listen()];
  expect(await adam.call(...COMMAND("/list"))).toEqual(SENT);
  expect(ran()).toEqual(["list"]);
  const both = ["Console: > list", "Server thread: There are 1 of a max of 20 players online: Mossfox"];
  expect(texts()).toEqual(both);
  await expect.poll(() => logLines(hers.heard()).map(({ source, message }) => `${source}: ${message}`)).toEqual(both);
  expect(theirs.text()).not.toContain('"type":"log"');
  expect(logLines((await nora.listen()).heard()).map(({ message }) => message)).toEqual(["> list", "There are 1 of a max of 20 players online: Mossfox"]);
  expect(log()).toEqual(['command adam {"text":"list"}']);
  // One of a mod keeps a slash of its own.
  expect(await nora.call(...COMMAND("//wand"))).toEqual(SENT);
  expect([ran().at(-1), texts().at(-2), game.opened]).toEqual(["//wand", "Console: > //wand", 1]);
  // Only an answer loses its colours: this is what was sent.
  expect(await nora.call(...COMMAND("say \u00a7aHello"))).toEqual(SENT);
  expect([ran().at(-1), texts().at(-2)]).toEqual(["say \u00a7aHello", "Console: > say \u00a7aHello"]);
});

test("only who has the console may send, and who lost it meanwhile may not", async () => {
  const { as, ran, parts } = await running();
  const [mira, jonas, nora] = [await as("mira"), await as("jonas"), await as("nora")];
  expect([await mira.call(...COMMAND("list")), await jonas.call(...COMMAND("list")), await nora.call(...COMMAND("list", "creative"))]).toEqual([refused(403, "forbidden"), refused(403, "forbidden"), refused(404, "unknown")]);
  // Between the gate and the change.
  const { change } = parts.sessions;
  vi.spyOn(parts.sessions, "change").mockImplementationOnce((work) => {
    parts.db.exec("UPDATE roles SET role = 'moderator' WHERE role = 'admin'");
    return change(work);
  });
  expect(await nora.call(...COMMAND("list"))).toEqual(refused(403, "forbidden"));
  expect(ran()).toEqual([]);
});

test("a command that cannot be written down is not sent", async () => {
  const { as, parts, ran, log, texts } = await running();
  const page = await as("nora");
  vi.spyOn(console, "error").mockImplementation(() => {});
  parts.db.exec("CREATE TRIGGER full BEFORE INSERT ON activity BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  for (const command of ["list", "stop"]) expect([command, (await page.call(...COMMAND(command)))[0]]).toEqual([command, 500]);
  // Behind them on the same line, so they would be there by now.
  await parts.control.ownLine("survival")!.send("say next", 1000);
  expect([ran(), log(), texts()]).toEqual([["say next"], [], []]);
  parts.db.exec("DROP TRIGGER full");
  expect(await page.call(...COMMAND("list"))).toEqual(SENT);
  expect([ran(), log()]).toEqual([["say next", "list"], ['command nora {"text":"list"}']]);
});

test("what is no command is refused, and nothing of it is logged", async () => {
  const { as, ran, log, texts } = await running();
  const page = await as("adam");
  for (const text of ["", " / ", "say a\nstop", "x".repeat(1401)]) expect(await page.call(...COMMAND(text)), text.slice(0, 20)).toEqual(refused(400, "invalid"));
  for (const body of [{}, { command: 1 }, { command: "list", more: 1 }]) expect(await page.call("POST", "/api/servers/survival/command", body)).toEqual(refused(400, "invalid"));
  expect([ran(), log(), texts()]).toEqual([[], [], []]);
});

test("the log of who did what gets no secret of a plugin, the console shows it", async () => {
  const { as, log, texts } = await running({ answer: () => "" });
  await (await as("adam")).call(...COMMAND("login S3CRET"));
  expect([log(), texts()]).toEqual([['command adam {"text":"login \u2026"}'], ["Console: > login S3CRET"]]);
});

test("a session sends at most 10 commands in a second, and another one is not held up", async () => {
  let time = 0;
  const { as, ran } = await running({ steady: () => time });
  const [page, other] = [await as("adam"), await as("adam")];
  for (let i = 0; i < 10; i++) {
    expect(await page.call(...COMMAND(`say ${i}`))).toEqual(SENT);
    time += 50;
  }
  expect(await page.call(...COMMAND("say 11"))).toEqual([429, { error: "wait", waitFor: 500 }]);
  expect(await other.call(...COMMAND("say other"))).toEqual(SENT);
  time += 499;
  expect((await page.call(...COMMAND("say 11")))[0]).toBe(429);
  time += 1;
  expect(await page.call(...COMMAND("say 12"))).toEqual(SENT);
  expect(ran().slice(10)).toEqual(["say other", "say 12"]);
});

test("a server that is off, on its way down or still starting says so, and nothing is sent or logged", async () => {
  const { as, parts, ran, log, texts } = await running();
  const page = await as("adam");
  for (const [state, error] of [["offline", "notRunning"], ["crashed", "notRunning"], ["stopping", "notRunning"], ["starting", "starting"]]) {
    parts.db.prepare("UPDATE servers SET state = ? WHERE id = 'survival'").run(state);
    for (const command of ["list", "stop"]) expect(await page.call(...COMMAND(command)), state).toEqual(refused(409, error));
  }
  expect([ran(), log(), texts()]).toEqual([[], [], []]);
});

test("without the line nothing is sent", async () => {
  const { as, now, parts, log, texts } = await running({ up: false });
  await expect.poll(now).toEqual(["starting", 1, null]);
  parts.db.exec("UPDATE servers SET state = 'online' WHERE id = 'survival'");
  expect(await (await as("adam")).call(...COMMAND("list"))).toEqual(refused(503, "noLine"));
  expect([log(), texts()]).toEqual([[], []]);
});

test("the line breaks: the one that ran may have run, those behind it were not sent, and none goes out again", async () => {
  let go = () => {};
  const { as, game, ran, texts } = await running({ answer: (command) => (command === "slow" ? new Promise((resolve) => (go = () => resolve("late"))) : "ok") });
  const page = await as("adam");
  const both = [page.call(...COMMAND("slow")), page.call(...COMMAND("say b"))];
  await expect.poll(() => [ran(), texts().length]).toEqual([["slow"], 2]);
  game.cut();
  go();
  expect(await Promise.all(both)).toEqual([refused(503, "mayHaveRun"), refused(503, "noLine")]);
  expect(texts().slice(2).sort()).toEqual(["Specula: No answer, it may have run: slow", "Specula: Not sent, the connection broke before: say b"]);
  await expect.poll(() => game.opened, { timeout: 4000 }).toBe(2);
  await expect.poll(async () => (await page.call(...COMMAND("say c")))[0]).toBe(204);
  expect(ran()).toEqual(["slow", "say c"]);
});

test("too many that wait are refused, and one without an answer in time may have run", async () => {
  let time = 0;
  const { as, ran, log } = await running({ steady: () => (time += 200), answer: () => new Promise(() => {}) });
  const page = await as("adam");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  const sent = Array.from({ length: 21 }, (_, i) => page.call(...COMMAND(`say ${i}`)));
  await vi.waitFor(() => expect(log().length).toBe(21));
  expect(await page.call(...COMMAND("say more"))).toEqual(refused(409, "full"));
  await vi.waitFor(() => expect(ran()).toEqual(["say 0"]));
  await vi.advanceTimersByTimeAsync(30_000);
  const answers = await Promise.all(sent);
  expect([answers[0], answers[20], log().length]).toEqual([refused(503, "noAnswer"), refused(409, "full"), 21]);
});

test("one that waits for 20 seconds is not sent any more, as the page gives up after 30", async () => {
  let go = () => {};
  const { as, ran, texts } = await running({ answer: (command) => (command === "slow" ? new Promise((resolve) => (go = () => resolve(""))) : "") });
  const page = await as("adam");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  const slow = page.call(...COMMAND("slow"));
  await vi.waitFor(() => expect(ran()).toEqual(["slow"]));
  const done = vi.fn();
  const late = page.call(...COMMAND("say late")).finally(done);
  await vi.waitFor(() => expect(texts().length).toBe(2));
  await vi.advanceTimersByTimeAsync(19_000);
  expect(done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(await late).toEqual(refused(409, "full"));
  expect(texts().at(-1)).toBe("Specula: Not sent, the commands before it took too long: say late");
  go();
  expect([await slow, await page.call(...COMMAND("say next")), ran()]).toEqual([SENT, SENT, ["slow", "say next"]]);
});

test.each(["stop", "/minecraft:stop", "STOP", "Minecraft:Stop", "/stop", "execute run stop", "/minecraft:execute run return run minecraft:stop"])("a typed %s is a stop: no crash, clean, and it stays off", async (command) => {
  const { as, docker, ran, now, log, texts } = await running();
  const page = await as("nora");
  const go = docker.hold("stop");
  expect(await page.call(...COMMAND(command))).toEqual(SENT);
  expect(now()).toEqual(["stopping", 0, null]);
  go();
  await expect.poll(now).toEqual(["offline", 0, null]);
  expect([docker.asked.includes("stop survival"), ran(), texts()]).toEqual([true, [], [`Console: > ${asTyped(tidyCommand(command))}`]]);
  expect(log()).toEqual([`command nora {"text":"${command.replace(/^\/+/, "")}"}`, "stopped nora"]);
});

test.each([["Paper", "restart"], ["Purpur", "/spigot:restart"], ["Paper", "execute run RESTART now"]])("on %s a typed %s is a restart: no crash, and it is started again", async (type, command) => {
  const { as, parts, docker, ran, now, log } = await running();
  parts.db.prepare("UPDATE servers SET type = ? WHERE id = 'survival'").run(type);
  parts.db.exec("INSERT INTO eula VALUES (1, 'x', 'olivia', 0)");
  const go = docker.hold("stop");
  expect(await (await as("nora")).call(...COMMAND(command))).toEqual(SENT);
  expect(now()).toEqual(["stopping", 1, null]);
  go();
  // Its line has a new password now, which this one does not know. serverPower.test.ts has the rest of a restart.
  await expect.poll(() => docker.asked.includes("start survival")).toBe(true);
  expect([now(), ran(), log().map((line) => line.split(" ")[0])]).toEqual([["starting", 1, null], [], ["command"]]);
});

test.each(["say stop", "execute run say stop", "stop now", "execute if entity @a run stop", "execute as @a run stop", "restart", "say restart", "//stop"])("%s goes to the server: it is no stop, or nobody knows whether it is one", async (command) => {
  const { as, docker, ran, now } = await running();
  expect(await (await as("nora")).call(...COMMAND(command))).toEqual(SENT);
  expect([ran(), now(), docker.asked.includes("stop survival")]).toEqual([[command], ["online", 1, null], false]);
});

test("an answer is cut like the log: long lines, control characters and how many lines", async () => {
  const answers = new Map([["long", "x".repeat(5000)], ["odd", "a\x07b\x1b[2Jc\u202ed\r\ne"], ["many", "line\n".repeat(3000)], ["nope", "Unknown or incomplete command, see below for errornope<--[HERE]"]]);
  const { as, lines, texts } = await running({ answer: (command) => answers.get(command)! });
  const page = await as("adam");
  const stream = await page.listen();
  await page.call(...COMMAND("long"));
  expect(lines().at(-1)!.message).toBe("x".repeat(2000));
  await page.call(...COMMAND("odd"));
  expect(texts().slice(-2)).toEqual(["Server thread: abcd", "Server thread: e"]);
  await page.call(...COMMAND("nope"));
  expect(lines().slice(-2)).toEqual(["Unknown or incomplete command, see below for error", "nope<--[HERE]"].map((message) => ({ level: "error", message, source: "Server thread", time: expect.any(String) })));
  await page.call(...COMMAND("many"));
  expect([lines().length, texts().at(-1)]).toEqual([2000, "Specula: 1,000 lines left out here, too many at once."]);
  await expect.poll(() => logLines(stream.heard()).length).toBeGreaterThan(100);
  expect(logLines(stream.heard()).length).toBeLessThanOrEqual(200);
});

test("what RCON glues together is cut into lines again", async () => {
  const NEW = "Unknown or incomplete command. See below for error", OLD = "Unknown or incomplete command, see below for error";
  const HELP = "/advancement (grant|revoke)/attribute <target> <attribute> (get|base|modifier)/execute (run|if|unless)/xp -> experience";
  const usages = ["/advancement (grant|revoke)", "/attribute <target> <attribute> (get|base|modifier)", "/execute (run|if|unless)", "/xp -> experience"];
  const PAPER_HELP = "\u00a7e--------- \u00a7fHelp: Index (1/23) \u00a7e---\n\u00a7f\u00a76/about: \u00a7fGets the version\n";
  // The command, what a real server answered, the lines of it.
  const cases: [string, string, string[]][] = [
    ["nonsense", `${NEW}nonsense<--[HERE]`, [NEW, "nonsense<--[HERE]"]],
    ["minecraft:whitelist reload", `${OLD}minecraft:whitelist reload<--[HERE]`, [OLD, "minecraft:whitelist reload<--[HERE]"]],
    ["//stop", `${OLD}//stop<--[HERE]`, [OLD, "//stop<--[HERE]"]],
    ["time set x", "Expected floattime set x<--[HERE]", ["Expected float", "time set x<--[HERE]"]],
    // Paper sends the break itself.
    ["time set x", "Expected float\ntime set x<--[HERE]", ["Expected float", "time set x<--[HERE]"]],
    ["nonsense", 'Unknown command. Type "/help" for help.\n', ['Unknown command. Type "/help" for help.']],
    // Made up after Minecraft's way to shorten a long command: "..." and the last 10 letters before the mistake.
    ["time set day now please", "Expected float...et day now please<--[HERE]", ["Expected float", "...et day now please<--[HERE]"]],
    ["help", HELP, usages],
    ["minecraft:help", HELP, usages],
    ["help xp", "/xp (add|set|query)/xp -> experience", ["/xp (add|set|query)", "/xp -> experience"]],
    ["help 1", PAPER_HELP, ["--------- Help: Index (1/23) ---", "/about: Gets the version"]],
    ["say /a/b", "/a/b", ["/a/b"]],
  ];
  let next = "", time = 0;
  const { as, texts } = await running({ answer: () => next, steady: () => (time += 200) });
  const page = await as("adam");
  for (const [command, answer, lines] of cases) {
    const before = texts().length;
    next = answer;
    expect(await page.call(...COMMAND(command)), command).toEqual(SENT);
    expect(texts().slice(before + 1), command).toEqual(lines.map((line) => `Server thread: ${line}`));
  }
});

test("the page hears how many lines of a huge answer it did not get", async () => {
  const { as } = await running({ answer: () => "line\n".repeat(3000) });
  const page = await as("adam");
  const stream = await page.listen();
  await page.call(...COMMAND("many"));
  const counts = () => logLines(stream.heard()).map(({ source, message }) => (source === "Specula" ? Number(/^[\d,]+/.exec(message)![0].replace(",", "")) : 1));
  await expect.poll(() => counts().some((count) => count > 1), { timeout: 4000 }).toBe(true);
  expect(counts().reduce((sum, count) => sum + count)).toBe(3001);
});
