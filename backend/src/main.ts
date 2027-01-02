import { join } from "node:path";
import { buildApp } from "./app.ts";
import { buildDoor } from "./bot/door.ts";
import { readConfig, StartError } from "./config.ts";
import { holdDataFolder, openDataFolder } from "./dataFolder.ts";
import { openDb } from "./db.ts";
import { makeRoom, withRoom } from "./disk.ts";
import { LOGGER } from "./http/shield.ts";
import { completeServers } from "./newServer.ts";
import { createParts } from "./parts.ts";
import { startSetup } from "./setup.ts";

// Docker waits 10 s before it kills.
const LONGEST_END = 4500;

function start() {
  const config = readConfig(process.env);
  makeRoom(config.dataDir);
  openDataFolder(config.dataDir);
  const hold = holdDataFolder(config.dataDir);
  const db = withRoom(config.dataDir, () => openDb(join(config.dataDir, "specula.db")));
  const parts = createParts({ config, db });
  return { config, db, hold, parts, app: buildApp(parts, { logger: LOGGER }), door: buildDoor(parts, { logger: LOGGER }) };
}

const notHere = (name: string) => (error: NodeJS.ErrnoException) => {
  throw error.code === "EADDRNOTAVAIL" ? new StartError(`${name} has to be an IP address of this machine, such as 127.0.0.1.`) : error;
};

try {
  const { config, db, hold, parts, app, door } = start();
  const leave = (code: number) => {
    db.close();
    hold.close();
    process.exit(code);
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      // A connection that never ends keeps the app from closing.
      setTimeout(leave, LONGEST_END, 0);
      Promise.all([app.close(), door?.close()]).then(
        () => leave(0),
        (error: unknown) => {
          app.log.error(error);
          leave(1);
        },
      );
    });
  }
  await completeServers(parts);
  await app.listen({ port: config.port, host: config.host }).catch(notHere("HOST"));
  if (door) {
    await door.listen({ port: config.botPort, host: config.botHost }).catch(async (error) => {
      // Open, it would keep the process alive.
      await app.close();
      notHere("BOT_HOST")(error);
    });
  } else console.log('BOT_SECRET is empty, so the Discord bot cannot connect. "npm run make-key" adds one.');
  // Only now: a start that finds its port taken must not end the code of the one that runs.
  const code = startSetup(parts);
  parts.disk.begin();
  parts.space.begin();
  parts.backups.begin();
  void parts.whitelist.begin();
  void parts.bans.begin();
  void parts.operators.begin();
  parts.control.begin().catch((error: unknown) => console.error("Bring the servers back:", error));
  parts.skins.begin();
  parts.ownCopies.begin();
  if (code) console.log(`Setup code: ${code}. Type it on the first page of Specula to set it up. The next start makes a new one.`);
} catch (error) {
  if (!(error instanceof StartError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
