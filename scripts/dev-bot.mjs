// Starts the Discord bot for development, with nothing of .env but what lets it into the backend. It must never have SECRET_KEY.
// Usage: npm run dev:bot
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isIPv6 } from "node:net";
import { parseEnv } from "node:util";

/** What Node and the system need, on Linux and Windows. */
const SYSTEM = ["PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "LANG", "TZ"];

/** The environment of the bot: text is what .env says, env the one of this script. */
export function botEnv(text, env) {
  const { BOT_SECRET = "", BOT_HOST, BOT_PORT } = parseEnv(text);
  const host = BOT_HOST?.trim() || "127.0.0.1";
  const url = `http://${isIPv6(host) ? `[${host}]` : host}:${BOT_PORT?.trim() || "8081"}`;
  const system = SYSTEM.filter((name) => env[name] !== undefined).map((name) => [name, env[name]]);
  return { ...Object.fromEntries(system), BOT_SECRET, BACKEND_URL: url };
}

if (import.meta.main) {
  const root = join(fileURLToPath(import.meta.url), "..", "..");
  const file = join(root, ".env");
  const env = botEnv(existsSync(file) ? readFileSync(file, "utf8") : "", process.env);
  const bot = spawn(process.execPath, ["--watch", "src/main.ts"], { cwd: join(root, "bot"), env, stdio: "inherit" });
  bot.on("exit", (code) => process.exit(code ?? 0));
  // Ctrl+C reaches the bot too, so it can log out first. On Windows --watch ends it before that.
  process.on("SIGINT", () => {});
  process.on("SIGTERM", () => bot.kill("SIGTERM"));
}
