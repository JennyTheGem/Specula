// For when the SECRET_KEY is lost: deletes what it locked, such as the bot token, and takes the new key from .env. Accounts, servers and the activity log stay.
// Usage: npm run forget-secrets
import { createActivityLog } from "../activity.ts";
import { StartError } from "../config.ts";
import { createSecretBox, fits, keyFrom, lockWith } from "../secretBox.ts";
import { command, sure } from "./command.ts";

await command(async (db, { secretKey }) => {
  const box = createSecretBox(keyFrom(secretKey, 'take what is there out of .env, run "npm run make-key", then this again.'));
  if (fits(db, box) !== false) return "Specula can start with this SECRET_KEY, nothing was deleted.";
  if (!(await sure('Stop Specula first. This deletes the stored bot token and everything else the old SECRET_KEY locked, accounts and servers stay. Type "yes" to go on: '))) throw new StartError("Nothing was deleted.");
  db.transaction(() => {
    const forgotten = db.prepare("DELETE FROM secrets RETURNING purpose").pluck().all();
    lockWith(db, box);
    if (forgotten.includes("botToken")) createActivityLog(db, Date.now).add("script", { kind: "discordTokenRemoved" });
  }).immediate();
  return "Done. Start Specula and enter the bot token again.";
});
