import { expect, test } from "vitest";
import { botEnv } from "./dev-bot.mjs";

const mark = "a-mark";
const BOT_SECRET = Buffer.alloc(32, "test").toString("base64");

test.each([["\n"], ["\r\n"]])("the bot gets its secret and the address of the backend, and nothing else of .env", (end) => {
  const text = [`SECRET_KEY=${mark}`, `BOT_SECRET=${BOT_SECRET}`, "BOT_PORT=9000", `DISCORD_TOKEN=${mark}`, "DATA_DIR=a-mark", "BACKEND_URL=http://a-mark", "NODE_OPTIONS=--a-mark"].join(end);
  expect(botEnv(text, { PATH: "bin", ...Object.fromEntries(["SECRET_KEY", "BOT_SECRET", "DISCORD_TOKEN", "NODE_OPTIONS", "OTHER"].map((name) => [name, mark])) })).toEqual({ PATH: "bin", BOT_SECRET, BACKEND_URL: "http://127.0.0.1:9000" });
});

test("without an .env the bot itself says what is missing", () => {
  expect(botEnv("", {})).toEqual({ BOT_SECRET: "", BACKEND_URL: "http://127.0.0.1:8081" });
  expect(botEnv("BOT_HOST=::1\nBOT_PORT=\n", {}).BACKEND_URL).toBe("http://[::1]:8081");
});
