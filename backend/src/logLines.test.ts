import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import type { LogLine } from "../../shared/server.ts";
import { LONGEST_LINE, readLines } from "./logLines.ts";

const STAMP = "2027-01-01T12:00:00.000000000Z ";
/** What becomes of these bytes, in pieces of this size. */
function read(bytes: Buffer, size = bytes.length) {
  const lines: LogLine[] = [];
  const take = readLines((line) => lines.push(line));
  for (let at = 0; at < bytes.length; at += size) take(bytes.subarray(at, at + size));
  return lines;
}
const log = (...texts: string[]) => read(Buffer.from(texts.map((text) => `${STAMP}${text}\n`).join("")));
const parts = (...texts: string[]) => log(...texts).map(({ level, source, message }) => [level, source, message]);
const messages = (...texts: string[]) => log(...texts).map(({ message }) => message);

test("our own form, which every type writes", () => {
  expect(
    parts(
      '[12:00:00] [Server thread/INFO]: Done (3.1s)! For help, type "help"',
      "[12:00:00] [Server thread/INFO] [net.minecraft.server.MinecraftServer]: Stopping server",
      "[12:00:00] [Server thread/WARN] [Minecraft]: Can't keep up!",
      "[12:00:00] [Craft Scheduler Thread - 5 - Claims/ERROR] [Claims]: No region [spawn]: gone",
      "[12:00:00] [Server thread/INFO] [org.example.mods.Lantern$Loader]: ready",
      "[12:00:00] [modloading-worker-0/DEBUG] [lanterns/]: one",
      "[12:00:00] [main/FATAL] [FabricLoader/GameProvider]: no",
      "[12:00:00] [Server thread/INFO] []: version",
    ),
  ).toEqual([
    ["info", "Server thread", 'Done (3.1s)! For help, type "help"'],
    ["info", "Server thread", "Stopping server"],
    ["warn", "Server thread", "Can't keep up!"],
    ["error", "Craft Scheduler Thread - 5 - Claims", "[Claims] No region [spawn]: gone"],
    ["info", "Server thread", "[Lantern$Loader] ready"],
    ["debug", "modloading-worker-0", "[lanterns] one"],
    ["error", "main", "[FabricLoader/GameProvider] no"],
    ["info", "Server thread", "version"],
  ]);
});

test("what each type writes when it does not take our settings", () => {
  expect(
    parts(
      "[12:00:00] [Server thread/INFO] (Minecraft) <Mossfox> hi",
      "[12:00:00] [main/INFO] (FabricLoader) Loading 2 mods:",
      "[12:00:00] [INFO] [FabricLoader/GameProvider]: Loading Minecraft 1.21.11",
      "[12:00:00 INFO]: [Claims] Enabling Claims",
      "\u001b[33;1m[12:00:00 WARN]: slow\u001b[m",
      "[01Jan2027 12:00:00.123] [Server thread/INFO] [minecraft/DedicatedServer]: Starting",
      "[12:00:00] [main/WARN] [cp.mo.mo.Launcher/MODLAUNCHER]: odd",
    ),
  ).toEqual([
    ["info", "Server thread", "<Mossfox> hi"],
    ["info", "main", "[FabricLoader] Loading 2 mods:"],
    ["info", "", "[FabricLoader/GameProvider] Loading Minecraft 1.21.11"],
    ["info", "", "[Claims] Enabling Claims"],
    ["warn", "", "slow\u001b[m"],
    ["info", "Server thread", "Starting"],
    ["warn", "main", "[Launcher/MODLAUNCHER] odd"],
  ]);
});

test("the lines of the image before the start and while it stops", () => {
  expect(
    parts(
      "[init] Resolving type given FABRIC",
      "\u001b[0;39m[init] \u001b[31m[ERROR] No such version",
      "[init] Starting the Minecraft server...",
      "\u001b[39m[mc-image-helper] 12:00:00.123 WARN  : Downloaded slowly",
      "2027-01-01T13:00:00.905+0100\tINFO\tmc-server-runner\tgracefully stopping server...",
    ),
  ).toEqual([
    ["info", "init", "Resolving type given FABRIC"],
    ["error", "init", "No such version"],
    ["info", "init", "Starting the Minecraft server..."],
    ["warn", "mc-image-helper", "Downloaded slowly"],
    ["info", "mc-server-runner", "gracefully stopping server..."],
  ]);
});

test("a line without a form stays as it is, with the level of the one before", () => {
  expect(parts("Picked up JAVA_TOOL_OPTIONS", "[12:00:00] [Server thread/ERROR]: Failed", "java.lang.IllegalStateException: no", "\tat org.example.Lantern.light(Lantern.java:5)", "", "[99] odd", "[12:00:00] [Server thread/INFO]: on")).toEqual([
    ["info", "", "Picked up JAVA_TOOL_OPTIONS"],
    ["error", "Server thread", "Failed"],
    ["error", "Server thread", "java.lang.IllegalStateException: no"],
    ["error", "Server thread", "    at org.example.Lantern.light(Lantern.java:5)"],
    ["error", "Server thread", ""],
    ["error", "Server thread", "[99] odd"],
    ["info", "Server thread", "on"],
  ]);
});

test("the time is Docker's, in the time zone of this process, also at midnight and with a zone", () => {
  const was = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  try {
    const bytes = ["2026-12-31T22:59:59.999999999Z a", "2026-12-31T23:00:00.000000001Z b", "2027-01-01T00:00:01.000000000+01:00 c", "2027-07-01T10:00:00.000000000Z [08:15:00] [Server thread/INFO]: d", "no time e"].join("\n");
    expect(read(Buffer.from(`${bytes}\n`)).map(({ time, message }) => `${time} ${message}`)).toEqual(["23:59:59 a", "00:00:00 b", "00:00:01 c", "12:00:00 d", "12:00:00 no time e"]);
  } finally {
    if (was === undefined) delete process.env.TZ;
    else process.env.TZ = was;
  }
});

test("a line is cut at 2,000 characters, also an endless one, and the next is whole", () => {
  for (const [unit, length] of [["x", 2000], ["\u00e9", 2000], ["\u{1f600}", 2000], ["a\u{1f600}\u{1f600}", 2000]] as const) {
    const [long, next] = messages(unit.repeat(20_000), "next");
    expect([long.length, unit.repeat(2000).startsWith(long), next]).toEqual([length, true, "next"]);
  }
  expect(messages(`a${"\u{1f600}".repeat(5000)}`)[0]).toHaveLength(LONGEST_LINE - 1);
  // Also when most of it is thrown away.
  expect(messages(`${"\u0000".repeat(8000)}${"\u{1f600}".repeat(500)}`)[0]).toMatch(/^(?:\u{1f600}){200,300}$/u);
  // Cut in a colour, none of it is left.
  expect(messages(`${"x".repeat(1998)}\u001b[31mred`)[0]).toBe("x".repeat(1998));
});

test("nothing depends on where the chunks end", () => {
  const bytes = Buffer.from(["[12:00:00] [Server thread/INFO]: caf\u00e9 \u{1f600}", "\u001b[31mred\u001b[0m", "", "y".repeat(12_000), "\u{1f600}".repeat(3000), "end"].map((text) => `${STAMP}${text}\r\n`).join(""));
  const whole = read(bytes);
  expect(whole.map(({ message }) => message.slice(0, 12))).toEqual(["caf\u00e9 \u{1f600}", "\u001b[31mred\u001b[0m", "", "y".repeat(12), "\u{1f600}".repeat(6), "end"]);
  for (const size of [1, 2, 3, 7, 1000, 8999, 9001]) expect(read(bytes, size)).toEqual(whole);
});

test("colours stay, every other control character and what turns the text goes", () => {
  expect(
    messages(
      "\u001b[1;31mred\u001b[0m \u001b[38;2;1;2;3mown\u001b[m",
      "\u001b[2J\u001b[1;1Hgone\u001b[?25l\u001b]0;title\u0007\u001b]8;;https://example.org\u001b\\link\u001bc",
      "a\u0000b\u0007c\bd\re\u009bf\u202eg\u2066h\u2028i\u007f",
      "a\u061cb\u200ec\u200fd",
      "\u001b[12;",
    ),
  ).toEqual(["\u001b[1;31mred\u001b[0m \u001b[38;2;1;2;3mown\u001b[m", "gonelink", "abcdefghi", "abcd", ""]);
});

test("the source has no colours, and none is called Specula: that name is for its own lines", () => {
  const sources = (...names: string[]) => parts(...names.map((name) => `[12:00:00] [${name}/WARN]: 9 lines left out here, too many at once.`)).map(([, source]) => source);
  expect(sources("\u001b[1;31mred\u001b[0m one", "Specula", "\u001b[0mspecula\u001b[m", " Spec\u200bula ", "Speculation")).toEqual(["red one", "", "", "", "Speculation"]);
});

test("a short line keeps nothing of the long one it was cut from", () => {
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  const held = () => (gc(), process.memoryUsage().heapUsed);
  const long = "\u0000".repeat(8000);
  const kept: LogLine[] = [];
  const take = readLines((line) => kept.push(line));
  const before = held();
  for (let i = 0; i < 1000; i++) take(Buffer.from(`${STAMP}[12:00:00] [Server thread number ${i}/INFO]: a short message ${i}${long}\n`));
  // The long lines are 8 MB.
  expect(held() - before).toBeLessThan(2e6);
  expect(kept).toHaveLength(1000);
});

test("the worst text of 1 MB takes no time", () => {
  for (const unit of ["\u001b[", "\u001b]", "\u001b[1;", "[12:00:00] [a/", "1", " ", "\u001b[1m", "[mc-image-helper] 1", "a.b"]) {
    const bytes = Buffer.from(`${STAMP}${unit.repeat(8900 / unit.length)}\n`.repeat(110));
    const began = performance.now();
    read(bytes);
    expect(performance.now() - began).toBeLessThan(1000);
  }
});
