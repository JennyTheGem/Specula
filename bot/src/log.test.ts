import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { DiscordAPIError, HTTPError } from "discord.js";
import { ESLint } from "eslint";
import { expect, test } from "vitest";
import { wordsOf } from "./log.ts";

const TOKEN = "made-up-mark.of-the.bot-token";
const URL_WITH_IT = `https://discord.example.org/webhooks/1/${TOKEN}`;

test("an error is only name, code, status and method", () => {
  const api = new DiscordAPIError({ code: 50001, message: `Missing ${TOKEN}` }, 50001, 403, "POST", URL_WITH_IT, { body: { token: TOKEN }, files: [] });
  const http = new HTTPError(502, TOKEN, "GET", URL_WITH_IT, { body: TOKEN, files: [] });
  const failed = new TypeError(`fetch failed ${URL_WITH_IT}`, { cause: Object.assign(new Error(TOKEN), { code: "ECONNREFUSED" }) });
  expect([api, http, failed].map(wordsOf)).toEqual(["DiscordAPIError, code 50001, status 403, method POST", "HTTPError, status 502, method GET", "TypeError"]);
  expect(wordsOf(Object.assign(new Error("x"), { name: "Error [TokenInvalid]", code: "TokenInvalid" }))).toBe("Error, code TokenInvalid");
});

test("a field that is no short plain word or number is left out", () => {
  for (const code of [TOKEN, URL_WITH_IT, "a".repeat(41), "two words", "a\nb", "", { TOKEN }, [TOKEN], () => TOKEN, true, null, Buffer.alloc(32, "door").toString("base64")]) expect(wordsOf({ name: code, code, status: code, method: code })).toBe("Error");
  for (const thrown of [TOKEN, null, undefined, 5, Symbol(TOKEN)]) expect(wordsOf(thrown)).toBe("Error");
  expect(wordsOf({ get code() { throw new Error(TOKEN); } })).toBe("Error");
});

test("nothing else in the bot can write, a lint rule keeps it so", async () => {
  const eslint = new ESLint();
  const complaints = async (code: string, filePath = "bot/src/backend.ts") => (await eslint.lintText(`${code}\n`, { filePath }))[0].messages.length;
  const ways = ["console.error(1);", "process.stderr.write('1');", "process['stdout'].write('1');", "process.emitWarning('1');", "globalThis.console.log(1);", "global.console.log(1);", "const { stderr } = process; stderr.write('1');", "import { log } from 'node:console'; log(1);", "import { stderr } from 'process'; stderr.write('1');", "import '../../frontend/src/x.ts';"];
  for (const file of ["bot/src/backend.ts", "bot/src/x.mjs", "bot/x.js"]) for (const way of ways) expect([file, way, await complaints(way, file)]).toEqual([file, way, 1]);
  expect([await complaints("process.exitCode = 1;"), await complaints("console.error(1);", "bot/src/log.ts")]).toEqual([0, 0]);
}, 60_000);

const LOG = pathToFileURL("bot/src/log.ts").href;
test.each([
  ["thrown later", `setTimeout(() => { throw error; });`],
  ["a rejected promise", `Promise.reject(error);`],
  ["rejected with a text", `Promise.reject(error.message);`],
])("what nobody caught ends the process and tells nothing: %s", (_, code) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "-e", `import { catchAll } from ${JSON.stringify(LOG)}; catchAll(); const error = Object.assign(new Error("${URL_WITH_IT}"), { code: "EPIPE", url: "${URL_WITH_IT}" }); ${code} setTimeout(() => console.log("still here"), 5000);`], { encoding: "utf8" });
  expect([status, stdout, stderr.trim()]).toEqual([1, "", expect.stringMatching(/^The bot stops because of an error nobody expected \(Error(, code EPIPE)?\)\.$/)]);
});
