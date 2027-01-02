// For after a break-in, or when the whole machine was put back: ends all sessions, known browsers and open links of everyone. Accounts, roles, passwords and two-factor stay. Specula can keep running.
// Usage: npm run end-sessions
import { createActivityLog } from "../activity.ts";
import { StartError } from "../config.ts";
import { emptyTables } from "../ownCopies.ts";
import { command } from "./command.ts";

await command((db) => {
  const ended = db.transaction(() => {
    // The code of an open setup would go too.
    if (!db.prepare("SELECT 1 FROM owner").get()) throw new StartError("Specula has no main owner yet: open it in a browser and finish the setup.");
    const count = db.prepare<[], number>("SELECT count(*) FROM sessions").pluck().get()!;
    emptyTables(db, "door");
    createActivityLog(db, Date.now).add("script", { kind: "everyoneSignedOut" });
    return count;
  }).immediate();
  const sessions = ended === 0 ? "Nobody was signed in." : `${ended} ${ended === 1 ? "session" : "sessions"} ended. Pages that are still open are signed out within about 5 seconds.`;
  return `Done. ${sessions}\nEveryone has to sign in again. All links to join are dead, those from Discord too: make new ones.\nPasswords, roles and two-factor are as they were.`;
}, process.argv.length > 2 ? "Usage: npm run end-sessions, with nothing behind it." : null);
