// For after a break-in, or when the whole machine was put back: ends all sessions, known browsers and open links of everyone. Accounts, roles, passwords and two-factor stay. Specula can keep running.
// Usage: npm run end-sessions
import { createActivityLog } from "../activity.ts";
import { isInDocker, StartError } from "../config.ts";
import { isAsMade } from "../db.ts";
import { emptyTables } from "../ownCopies.ts";
import { command } from "./command.ts";

await command((db) => {
  const asMade = isAsMade(db);
  const end = db.transaction(() => {
    // The code of an open setup would go too.
    if (!db.prepare("SELECT 1 FROM owner").get()) throw new StartError("Specula has no main owner yet: open it in a browser and finish the setup.");
    const count = db.prepare<[], number>("SELECT count(*) FROM sessions").pluck().get()!;
    // Last, so that nothing the entry sets off is left.
    createActivityLog(db, Date.now).add("script", { kind: "everyoneSignedOut" });
    emptyTables(db, "door");
    return count;
  });
  let ended = 0;
  try {
    ended = end.immediate();
  } catch (error) {
    // A hidden trigger can stop it too.
    if (asMade || error instanceof StartError) throw error;
  }
  if (!asMade) throw new StartError(`Someone changed the database itself: it has parts that Specula did not make, and those can keep sessions open or let someone in again. Stop Specula and put a copy from before that back with "${isInDocker() ? "docker compose run --rm backend " : ""}npm run restore-own".`);
  const sessions = ended === 0 ? "Nobody was signed in." : `${ended} ${ended === 1 ? "session" : "sessions"} ended. Pages that are still open are signed out within about 5 seconds.`;
  return `Done. ${sessions}\nEveryone has to sign in again. All links to join are dead, those from Discord too: make new ones.\nPasswords, roles and two-factor are as they were.`;
}, process.argv.length > 2 ? "Usage: npm run end-sessions, with nothing behind it." : null);
