import { join } from "node:path";
import { buildApp } from "./app.ts";
import { readConfig, StartError } from "./config.ts";
import { openDb } from "./db.ts";
import { LOGGER } from "./http/shield.ts";
import { createParts } from "./parts.ts";

// Docker waits 10 s before it kills.
const LONGEST_END = 4500;

function start() {
  const config = readConfig(process.env);
  const db = openDb(join(config.dataDir, "specula.db"));
  return { config, db, app: buildApp(createParts({ config, db }), { logger: LOGGER }) };
}

try {
  const { config, db, app } = start();
  const leave = (code: number) => {
    db.close();
    process.exit(code);
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      // A connection that never ends keeps the app from closing.
      setTimeout(leave, LONGEST_END, 0);
      app.close().then(
        () => leave(0),
        (error: unknown) => {
          app.log.error(error);
          leave(1);
        },
      );
    });
  }
  await app.listen({ port: config.port, host: config.host });
} catch (error) {
  if (!(error instanceof StartError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
