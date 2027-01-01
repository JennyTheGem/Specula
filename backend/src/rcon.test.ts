import { execFile } from "node:child_process";
import { connect, type Socket } from "node:net";
import { promisify, inspect } from "node:util";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MAX_COMMAND_BYTES, tidyCommand } from "../../shared/command.ts";
import { settle, tick, until } from "../../shared/testTime.ts";
import { MAX_WAITING, openRcon, RconError, type Rcon, type RconOptions } from "./rcon.ts";
import { fakeRcon, rconPacket, type RconAsked } from "./testRcon.ts";

const cleanup: (() => unknown)[] = [];
// The timers of the line stand still until a test moves them, the network does not.
beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(async () => {
  for (const undo of cleanup.splice(0).reverse()) await undo();
  vi.useRealTimers();
});

/** Until both ends of every line are closed, so whoever tries again has set its timer. */
const gone = () => until(() => !process.getActiveResourcesInfo().includes("TCPSocketWrap"));
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
/** In MB. Buffers of the network go some moments and collections later, what is kept never does: the lowest of a few looks. */
async function used() {
  let least = Infinity;
  for (let look = 0; look < 5; look++) {
    await settle();
    gc();
    const { heapUsed, arrayBuffers } = process.memoryUsage();
    least = Math.min(least, heapUsed + arrayBuffers);
  }
  return least / 1e6;
}

async function fake(given?: Parameters<typeof fakeRcon>[0]) {
  const server = await fakeRcon(given);
  cleanup.push(server.close);
  return server;
}
function open(options: RconOptions): Rcon {
  const rcon = openRcon(options);
  cleanup.push(rcon.close);
  return rcon;
}
async function ready(options: RconOptions) {
  const rcon = open(options);
  await until(() => rcon.state === "connected");
  return rcon;
}
/** What it fails with, as [problem, mayHaveRun]. */
const failure = (sent: Promise<unknown>) =>
  sent.then(
    (answer) => `answered ${answer}`,
    (error) => (error instanceof RconError ? [error.problem, error.mayHaveRun] : error),
  );
/** Something else than the usual answer to a command, the login works. */
const lies = (lie: (socket: Socket, asked: RconAsked) => unknown) => ({
  instead: async (socket: Socket, asked: RconAsked) => asked.type !== 3 && (await lie(socket, asked)) !== false,
});

test("the fake server is as strict as the real one", async () => {
  const server = await fake();
  const say = async (...writes: Buffer[]) => {
    const socket = connect(server.port, server.host);
    cleanup.push(() => socket.destroy());
    let got = Buffer.alloc(0);
    let closed = false;
    socket.on("data", (piece) => (got = Buffer.concat([got, piece]))).on("close", () => (closed = true)).on("error", () => {});
    for (const bytes of writes) {
      const before = got.length;
      socket.write(bytes);
      // Sent sooner, the next one could be in the same read.
      await until(() => closed || got.length > before);
    }
    await settle();
    return { got, closed };
  };
  const login = rconPacket(1, 3, "right");
  const two = await say(login, Buffer.concat([rconPacket(2, 2, "a"), rconPacket(3, 2, "b")]));
  const long = await say(login, rconPacket(2, 2, "x".repeat(1447)));
  const before = await say(rconPacket(2, 2, "a"));
  expect([two.closed, long.closed, before.closed, server.ran]).toEqual([true, true, false, []]);
  expect(before.got).toEqual(rconPacket(-1, 2, ""));
  const fits = await say(login, rconPacket(2, 2, "x".repeat(1446)), rconPacket(3, 200, ""));
  expect(fits.got.toString()).toContain("Unknown request c8");
  expect(server.ran).toEqual(["x".repeat(1446)]);
});

test("50 commands at the same moment, 20 at a time, all run in their order", async () => {
  // Every third answer has to be asked for its end.
  const server = await fake({ answer: (command) => command + (Number(command.slice(4)) % 3 ? "" : ".".repeat(9000)) });
  const rcon = await ready(server);
  const commands = Array.from({ length: 50 }, (_, i) => `say ${i}`);
  const left = commands.entries();
  const answers: string[] = [];
  await Promise.all(Array.from({ length: 20 }, async () => {
    for (const [i, command] of left) answers[i] = await rcon.send(command);
  }));
  expect(server.ran).toEqual(commands);
  expect(answers.map((answer) => answer.replace(/\.+$/, ""))).toEqual(commands);
  expect([answers[3].length, answers[4].length, server.opened]).toEqual([9005, 5, 1]);
});

test("one more than 20 that wait gets its error at once, the others still run", async () => {
  let go = () => {};
  const server = await fake({ answer: (command) => (command === "0" ? new Promise((resolve) => (go = () => resolve("first"))) : command) });
  const rcon = await ready(server);
  const sent = Array.from({ length: 1 + MAX_WAITING }, (_, i) => rcon.send(`${i}`));
  expect(MAX_WAITING).toBe(20);
  expect(await failure(rcon.send("over"))).toEqual(["full", false]);
  await until(() => server.ran.length);
  go();
  expect(await Promise.all(sent)).toEqual(["first", ...Array.from({ length: 20 }, (_, i) => `${i + 1}`)]);
  expect(server.ran).not.toContain("over");
});

test("when the line breaks, one may have run, the others did not, and nothing is sent again", async () => {
  const server = await fake({ answer: (command) => (command === "ban" ? new Promise(() => {}) : command) });
  const rcon = await ready(server);
  const sent = [rcon.send("ban"), rcon.send("second"), rcon.send("third")].map(failure);
  await until(() => server.ran.length);
  server.cut();
  expect(await Promise.all(sent)).toEqual([["lost", true], ["offline", false], ["offline", false]]);
  expect(rcon.state).toBe("connecting");
  expect(await failure(rcon.send("now"))).toEqual(["offline", false]);
  await wait(1000);
  await until(() => rcon.state === "connected");
  await settle();
  expect(server.ran).toEqual(["ban"]);
  expect(await rcon.send("after")).toBe("after");
});

test.each<[string, (socket: Socket, asked: RconAsked) => unknown]>([
  ["a length of 2 GB", (socket, { id }) => socket.write(rconPacket(id, 0, "", 2 ** 31 - 1))],
  ["a negative length", (socket, { id }) => socket.write(rconPacket(id, 0, "", -5))],
  ["a length of 9", (socket, { id }) => socket.write(rconPacket(id, 0, "", 9))],
  ["a length of 16395", (socket, { id }) => socket.write(rconPacket(id, 0, "a".repeat(16_385)))],
  ["a wrong id", (socket, { id }) => socket.write(rconPacket(id + 1, 0, "hi"))],
  ["the id 0", (socket) => socket.write(rconPacket(0, 0, "hi"))],
  ["the id -1", (socket) => socket.write(rconPacket(-1, 2, ""))],
])("%s closes the line, and it comes back", async (_, lie) => {
  let lying = true;
  const server = await fake(lies((socket, asked) => (lying ? void lie(socket, asked) : false)));
  const rcon = await ready(server);
  expect(await failure(rcon.send("list"))).toEqual(["answer", true]);
  await until(() => !server.lines.size);
  lying = false;
  await wait(1000);
  await until(() => rcon.state === "connected");
  expect(await rcon.send("list")).toBe("did list");
});

test.each<[string, (id: number) => Buffer]>([
  ["the length", (id) => rconPacket(id, 0, "hi").subarray(0, 2)],
  ["a packet", (id) => rconPacket(id, 0, "There are 2 of 20").subarray(0, 20)],
  ["the parts", (id) => rconPacket(id, 0, "a".repeat(4096))],
])("a line that closes in the middle of %s gives no half answer", async (_, half) => {
  const server = await fake(lies((socket, { id, type }) => type === 2 && socket.end(half(id))));
  const rcon = await ready(server);
  expect(await failure(rcon.send("list"))).toEqual(["lost", true]);
});

test.each<[string, (socket: Socket, id: number) => unknown]>([
  ["a wrong id", (socket, id) => socket.write(rconPacket(id + 6, 2, ""))],
  ["a length of 2 GB", (socket, id) => socket.write(rconPacket(id, 2, "", 2 ** 31 - 1))],
  ["half a packet and a close", (socket, id) => socket.end(rconPacket(id, 2, "").subarray(0, 7))],
])("%s as the answer to the password is no sign in", async (_, lie) => {
  const server = await fake({ instead: (socket, { id }) => (lie(socket, id), true) });
  const states: string[] = [];
  const rcon = open({ ...server, onState: (state) => states.push(state) });
  await until(() => server.opened && !server.lines.size);
  await gone();
  expect(await failure(rcon.send("list"))).toEqual(["offline", false]);
  await wait(1000);
  await until(() => server.opened === 2);
  expect(states).toEqual([]);
});

test.each([14, 7])("an answer sent ahead with the sign in, %i bytes of it, is none for a command that onState sends", async (sent) => {
  const forged = rconPacket(2, 0, "");
  const server = await fake({
    instead: (socket, { id, type }) => {
      socket.write(type === 3 ? Buffer.concat([rconPacket(id, 2, ""), forged.subarray(0, sent)]) : forged.subarray(sent));
      return true;
    },
  });
  let first: Promise<unknown> | undefined;
  const rcon = open({ ...server, onState: () => (first ??= failure(rcon.send("ban Mossfox"))) });
  await until(() => first);
  expect(await first).toEqual(["offline", false]);
});

test("an onState that throws goes into the log, and the line goes on", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  cleanup.push(() => log.mockRestore());
  const full = new Error("disk full");
  const server = await fake();
  let late = false;
  const rcon = await ready({
    ...server,
    onState: () => {
      if (late) return Promise.reject(full);
      throw full;
    },
  });
  expect(await rcon.send("list")).toBe("did list");
  late = true;
  server.cut();
  await until(() => rcon.state === "connecting");
  await settle();
  expect(log.mock.calls).toEqual([[full], [full]]);
});

test.each([21, 7, 2])("what comes without a question closes the line, also right behind an answer and only %i bytes of it", async (sent) => {
  const server = await fake(lies((socket, { id, text }) => socket.write(Buffer.concat([rconPacket(id, 0, text), rconPacket(id + 1, 0, "made up").subarray(0, sent)]))));
  const rcon = await ready(server);
  expect(await Promise.all([failure(rcon.send("one")), failure(rcon.send("two"))])).toEqual(["answered one", ["offline", false]]);
  await wait(1000);
  await until(() => rcon.state === "connected");
  [...server.lines][0].write(rconPacket(7, 0, "hello"));
  await until(() => rcon.state === "connecting");
});

test("an endless answer ends after 1 MB, memory stays flat, and another server answers meanwhile", async () => {
  let written = 0;
  const server = await fake(
    lies(async (socket, { id, text }) => {
      if (text === "good") return false;
      const part = rconPacket(id, 0, "x".repeat(16_000));
      while (!socket.destroyed) {
        written += part.length;
        if (!socket.write(part)) await tick();
      }
    }),
  );
  const good = await ready(await fake());
  const rcon = await ready(server);
  let before = 0;
  for (let round = 1; round <= 23; round++) {
    // The first ones also load code.
    if (round === 4) [before, written] = [await used(), 0];
    const endless = failure(rcon.send("list"));
    expect(await good.send(`say ${round}`)).toBe(`did say ${round}`);
    expect(await endless).toEqual(["answer", true]);
    await wait(1000);
    await until(() => rcon.state === "connected");
    // So that the next try comes after a second again.
    await rcon.send("good");
  }
  const more = (await used()) - before;
  console.log(`20 endless answers: ${(written / 1e6).toFixed(1)} MB sent by the server, ${more.toFixed(2)} MB more in memory`);
  expect(written).toBeGreaterThan(20e6);
  expect(more).toBeLessThan(2);
});

test("an answer that comes in single bytes and never ends is over after 30 seconds, memory stays flat, and another server answers meanwhile", async () => {
  let written = 0;
  const server = await fake(
    lies(async (socket, { id }) => {
      for (const byte of rconPacket(id, 0, "x".repeat(16_000)).subarray(0, 3000)) {
        socket.write(Buffer.of(byte));
        written++;
        await tick();
      }
    }),
  );
  const good = await ready(await fake());
  const rcon = await ready(server);
  await good.send("list");
  const before = await used();
  const sent = failure(rcon.send("list"));
  await until(() => written > 100);
  for (let i = 0; i < 20; i++) expect(await good.send(`say ${i}`)).toBe(`did say ${i}`);
  expect(written).toBeLessThan(3000);
  await until(() => written === 3000);
  const more = (await used()) - before;
  console.log(`3000 single bytes: ${more.toFixed(2)} MB more in memory`);
  expect(more).toBeLessThan(1);
  await wait(29_999);
  await settle();
  expect(rcon.state).toBe("connected");
  await wait(1);
  expect(await sent).toEqual(["late", true]);
});

test("a true answer in single bytes comes back whole, also with letters cut in two between the packets", async () => {
  const text = "Kaffee für 20 🦊 und ein Käse ".repeat(400);
  const bytes = Buffer.from(text);
  const server = await fake(
    lies(async (socket, { id, type }) => {
      const parts = type === 2 ? Array.from({ length: Math.ceil(bytes.length / 4097) }, (_, i) => rconPacket(id, 0, bytes.subarray(i * 4097, (i + 1) * 4097))) : [rconPacket(id, 0, "Unknown request c8")];
      for (const byte of Buffer.concat(parts)) {
        socket.write(Buffer.of(byte));
        if (byte % 16 === 0) await tick();
      }
    }),
  );
  const rcon = await ready(server);
  expect(await rcon.send("list")).toBe(text);
});

test("a list of 200 names comes back complete, and so does whatever ends exactly on a part", async () => {
  const names = Array.from({ length: 200 }, (_, i) => `Player_${String(i).padStart(9, "0")} (069a79f4-44e9-4726-a5be-${String(i).padStart(12, "0")})`);
  const list = `There are 200 of a max of 200 players online: ${names.join(", ")}`;
  const texts: Record<string, string> = { "list uuids": list, none: "", part: "a".repeat(4096), parts: "ä".repeat(8192), next: "a".repeat(4097), section: "§cNo\n\0\ufeff" };
  const server = await fake({ answer: (command) => texts[command] });
  const rcon = await ready(server);
  expect(list.length).toBeGreaterThan(2 * 4096);
  const got = await Promise.all(Object.keys(texts).map((command) => rcon.send(command)));
  expect(got).toEqual(Object.values(texts));
  expect(server.opened).toBe(1);
});

test("what Minecraft cannot take never goes out, the longest that fits does", async () => {
  const server = await fake();
  const rcon = await ready(server);
  const longest = "x".repeat(MAX_COMMAND_BYTES);
  const umlauts = "ä".repeat(MAX_COMMAND_BYTES / 2);
  const bad = [longest + "x", "ä".repeat(1000), "", "say a\nstop", "say a\0", "say\ta", 5 as unknown as string];
  expect(await Promise.all(bad.map((command) => failure(rcon.send(command))))).toEqual([["long", false], ["long", false], ...Array(5).fill(["command", false])]);
  await rcon.send(longest);
  await rcon.send(umlauts);
  // As the page sends them. The real one takes a slash off itself.
  for (const typed of [" /list ", "//wand", "/ stop"]) await rcon.send(tidyCommand(typed));
  expect(server.ran).toEqual([longest, umlauts, "list", "//wand", " stop"]);
  expect(server.opened).toBe(1);
});

test("a command that takes 10 seconds still gives its answer, after 30 the line closes", async () => {
  let go = () => {};
  const server = await fake({ answer: (command) => new Promise((resolve) => (go = () => resolve(`${command} is far`))) });
  const rcon = await ready(server);
  const slow = rcon.send("locate");
  await until(() => server.ran.length === 1);
  await wait(10_000);
  go();
  expect(await slow).toBe("locate is far");
  // Its 30 seconds are its own.
  const silent = failure(rcon.send("again"));
  await until(() => server.ran.length === 2);
  await wait(29_999);
  expect(rcon.state).toBe("connected");
  await wait(1);
  expect(await silent).toEqual(["late", true]);
  expect(rcon.state).toBe("connecting");
});

test("tries again after 1, 2, 4, 8, 16 and then every 30 seconds, and after a good answer from 1 on", async () => {
  let closes = true;
  const server = await fake({ instead: (socket) => closes && !!socket.destroy() });
  const states: string[] = [];
  const rcon = open({ ...server, onState: (state) => states.push(state) });
  await until(() => server.opened === 1 && !server.lines.size);
  await gone();
  let seen = 1;
  for (const seconds of [1, 2, 4, 8, 16, 30, 30]) {
    await settle();
    await wait(seconds * 1000 - 1);
    await settle();
    expect(server.opened, `before ${seconds}`).toBe(seen);
    if (seen === 7) closes = false;
    await wait(1);
    await until(() => server.opened === seen + 1);
    seen++;
    if (closes) await gone();
  }
  await until(() => rcon.state === "connected");
  await rcon.send("list");
  server.cut();
  await until(() => rcon.state === "connecting");
  await wait(1000);
  await until(() => rcon.state === "connected");
  expect(states).toEqual(["connected", "connecting", "connected"]);
});

test("a server that starts gets a try every second until it answers once, and a growing pause after that", async () => {
  let closes = true;
  const server = await fake({ instead: (socket) => closes && !!socket.destroy() });
  const rcon = open({ ...server, starts: true });
  const tries = async (seconds: number, seen: number) => {
    await settle();
    await wait(seconds * 1000 - 1);
    await settle();
    expect(server.opened).toBe(seen);
    await wait(1);
    await until(() => server.opened === seen + 1 && (!closes || !server.lines.size));
  };
  await until(() => server.opened === 1 && !server.lines.size);
  for (let seen = 1; seen < 8; seen++) {
    if (seen === 7) closes = false;
    await tries(1, seen);
  }
  await until(() => rcon.state === "connected");
  closes = true;
  server.cut();
  await until(() => rcon.state === "connecting");
  await tries(1, 8);
  await tries(2, 9);
  await tries(4, 10);
});

test("nobody there, or someone who says nothing, only means that it tries on", async () => {
  const gone = await fakeRcon();
  await gone.close();
  const nobody = open(gone);
  expect(await failure(nobody.send("list"))).toEqual(["offline", false]);
  const silent = await fake({ instead: () => true });
  open(silent);
  await until(() => silent.lines.size);
  await wait(9_999);
  expect([silent.opened, silent.lines.size]).toEqual([1, 1]);
  await wait(1);
  await until(() => !silent.lines.size);
  await wait(1000);
  await until(() => silent.opened === 2);
  expect(nobody.state).toBe("connecting");
});

test("a wrong password is told once and tried only every 30 seconds", async () => {
  const server = await fake();
  const states: string[] = [];
  const rcon = open({ ...server, password: "wrong", onState: (state) => states.push(state) });
  await until(() => rcon.state === "wrongPassword");
  expect(await failure(rcon.send("list"))).toEqual(["offline", false]);
  for (const tries of [2, 3]) {
    await gone();
    await wait(29_999);
    await settle();
    expect(server.opened).toBe(tries - 1);
    await wait(1);
    await until(() => server.opened === tries && !server.lines.size);
  }
  await settle();
  expect(states).toEqual(["wrongPassword"]);
  expect(server.ran).toEqual([]);
});

test("neither the password nor a command is in an error or in the line itself", async () => {
  const server = await fake({ password: "SECRET-word", answer: () => new Promise(() => {}) });
  const rcon = await ready(server);
  const caught: unknown[] = [];
  const keep = (sent: Promise<unknown>) => sent.catch((error) => void caught.push(error));
  const running = [keep(rcon.send("login SECRET")), ...Array.from({ length: 20 }, () => keep(rcon.send("login SECRET")))];
  await keep(rcon.send("login SECRET"));
  await keep(rcon.send("login\nSECRET"));
  await keep(rcon.send("SECRET".repeat(1000)));
  const during = inspect([rcon, running], { depth: Infinity, showHidden: true });
  await until(() => server.ran.length);
  server.cut();
  await Promise.all(running);
  rcon.close();
  await keep(rcon.send("login SECRET"));
  expect(() => openRcon({ ...server, password: "SECRET\n" })).toThrow("RCON cannot take this password");
  expect(new Set(caught.map((error) => (error as RconError).problem))).toEqual(new Set(["full", "command", "long", "lost", "offline", "closed"]));
  const all = during + inspect(caught, { depth: Infinity, showHidden: true }) + caught.map((error) => `${error} ${(error as Error).stack} ${JSON.stringify(error)}`).join();
  expect(all).not.toContain("SECRET");
});

test("close ends everything that waits, at any time and also twice", async () => {
  const server = await fake({ answer: () => new Promise(() => {}) });
  const states: string[] = [];
  const rcon = await ready({ ...server, onState: (state) => states.push(state) });
  const sent = [rcon.send("one"), rcon.send("two")].map(failure);
  await until(() => server.ran.length);
  rcon.close();
  rcon.close();
  expect(await Promise.all(sent)).toEqual([["closed", true], ["closed", false]]);
  expect(await failure(rcon.send("three"))).toEqual(["closed", false]);
  expect(rcon.state).toBe("closed");

  // While it connects, and while it waits for its next try.
  const early = open({ ...server, onState: (state) => states.push(state) });
  early.close();
  const broken = await ready(server);
  server.cut();
  await until(() => broken.state === "connecting");
  broken.close();
  // From inside of what it tells.
  const inside: Rcon = open({ ...server, onState: () => inside.close() });
  await until(() => inside.state === "closed" && !server.lines.size);
  const { opened } = server;
  await wait(120_000);
  await settle();
  expect([states, server.opened, server.lines.size, vi.getTimerCount()]).toEqual([["connected"], opened, 0, 0]);
});

test("a closed line keeps no process running", async () => {
  const server = await fake({ answer: () => new Promise(() => {}) });
  const code = `
    const { openRcon } = await import(${JSON.stringify(new URL("rcon.ts", import.meta.url).href)});
    const to = { host: "127.0.0.1", port: ${server.port}, password: "right" };
    openRcon(to).close();
    const wrong = openRcon({ ...to, password: "wrong", onState: () => wrong.close() });
    const rcon = openRcon({ ...to, onState: () => {
      rcon.send("one").catch((error) => console.log(error.problem));
      rcon.send("two").catch((error) => console.log(error.problem));
      setTimeout(() => rcon.close(), 50);
    } });`;
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", code], { timeout: 20_000 });
  expect(stdout.trim().split(/\r?\n/)).toEqual(["closed", "closed"]);
});
