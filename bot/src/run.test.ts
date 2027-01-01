import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { expect, test, type TestContext } from "vitest";
import { testDiscord, testGuild } from "./testDiscord.ts";

const BOT_SECRET = Buffer.alloc(32, "door").toString("base64");
const start = (env: Record<string, string>) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["bot/src/main.ts"], { env: { SYSTEMROOT: process.env.SYSTEMROOT, ...env }, encoding: "utf8", timeout: 30_000 });
  return [status, stdout, stderr.trim()];
};
const marked = (name: string) => ({ [name]: "a-mark" });

/** A process that calls run and then does more. A message to it is a signal, since Windows has none, and the process says itself how long its end took. */
function running({ onTestFinished }: Pick<TestContext, "onTestFinished">, url: string, options: object, more = "") {
  const code = `import { writeSync } from "node:fs"; import { run } from ${JSON.stringify(pathToFileURL("bot/src/run.ts").href)}; process.once("message", (signal) => { const asked = performance.now(); process.once("exit", () => writeSync(1, "Ended after " + Math.round(performance.now() - asked) + " ms")); setTimeout(() => writeSync(1, "Not over after 5 s\\n"), 5000).unref(); process.emit(signal); }); run(process.env, ${JSON.stringify(options)}); ${more}`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", code], { env: { SYSTEMROOT: process.env.SYSTEMROOT, BOT_SECRET, BACKEND_URL: url }, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  onTestFinished(() => void child.kill());
  const it = { child, text: "", ended: once(child, "close") };
  for (const stream of [child.stdout, child.stderr]) stream?.on("data", (part) => (it.text += part));
  return it;
}

// Several at the same moment: most of the time is the start of the process, or its waiting.
test.concurrent("what nobody caught ends the whole bot, without a word of it", async (own) => {
  const it = running(own, "http://127.0.0.1:1", {}, 'setTimeout(() => Promise.reject(new Error("a-mark")), 1000);');
  expect([(await it.ended)[0], it.text.trim().split("\n")]).toEqual([1, ["The backend cannot be reached, the bot goes on trying (TypeError).", "The bot stops because of an error nobody expected (Error)."]]);
});

test.concurrent.for<[string, boolean]>([
  ["SIGINT", false],
  ["SIGTERM", false],
  ["SIGTERM", true],
])("on %s it leaves Discord and ends in time, also when Discord does not answer: %s", async ([signal, deaf], own) => {
  const token = "made-up-one.of-the.bot-token";
  const discord = await testDiscord();
  discord.bots.set(token, [testGuild(1)]);
  const backend = createServer((request, response) => void (request.url === "/stream" ? response.write(`${JSON.stringify({ token, tokenSetAt: 1, channels: [], remove: [], own: [], whitelist: [], states: [], messages: [] })}\n`) : response.writeHead(204).end())).listen(0, "127.0.0.1");
  await once(backend, "listening");
  own.onTestFinished(() => {
    discord.close();
    backend.closeAllConnections();
    backend.close();
  });
  const it = running(own, `http://127.0.0.1:${(backend.address() as AddressInfo).port}`, discord.options);
  await own.expect.poll(() => it.text, { timeout: 20_000 }).toContain("Online in Discord");
  expect(discord.online()).toEqual([token]);
  discord.deaf = deaf;
  it.child.send(signal);
  expect((await it.ended)[0]).toBe(0);
  // By timers of the process: on a slow computer both are late, and the one for less time is still first.
  expect(it.text).not.toContain("Not over after 5 s");
  // Docker kills it then.
  expect(Number(/Ended after (\d+) ms$/.exec(it.text)?.[1])).toBeLessThan(10_000);
  // It said goodbye, it did not only vanish.
  expect(discord.goodbyes).toBe(1);
});

test("the bot stops at once with SECRET_KEY in its environment or without its own secret", () => {
  expect(start({ BOT_SECRET, ...marked("SECRET_KEY") })).toEqual([1, "", "SECRET_KEY is in the environment of the bot, and it must never have that one: give it only BOT_SECRET and BACKEND_URL."]);
  // What an older version read counts for nothing.
  expect(start(marked("DISCORD_TOKEN"))).toEqual([1, "", expect.stringMatching(/^BOT_SECRET is missing: [^\n]+\.$/)]);
});
