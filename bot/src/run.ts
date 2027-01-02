import type { ClientOptions } from "discord.js";
import { connectBackend } from "./backend.ts";
import { readConfig, StartError, type Config } from "./config.ts";
import { createDiscord } from "./discord.ts";
import { catchAll, complain } from "./log.ts";

// Docker waits 10 s before it kills.
const LONGEST_END = 4000;

function configOf(env: Record<string, string | undefined>): Config | null {
  try {
    return readConfig(env);
  } catch (error) {
    if (!(error instanceof StartError)) throw error;
    complain(error.message);
    process.exitCode = 1;
    return null;
  }
}

/** The whole bot. options are only for a made up Discord, no setting leads to them. */
export function run(env: Record<string, string | undefined>, options?: Partial<ClientOptions>) {
  catchAll();
  const config = configOf(env);
  if (!config) return;
  const discord = createDiscord({ tell: (report) => backend.tell(report), keep: (report) => backend.keep(report), link: (wish) => backend.link(wish), told: (id) => backend.told(id), isOpen: () => backend.isOpen() }, options);
  const backend = connectBackend(config, discord.want);

  let leaving = false;
  const leave = () => {
    if (leaving) return;
    leaving = true;
    // Discord may never answer the goodbye.
    setTimeout(() => process.exit(0), LONGEST_END);
    // The backend last: it has to hear of a channel the bot is making right now.
    void discord.close().then(() => {
      backend.close();
      process.exit(0);
    });
  };
  process.on("SIGINT", leave).on("SIGTERM", leave);
}
