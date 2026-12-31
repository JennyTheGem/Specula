// For when the SECRET_KEY is lost: deletes what it locked, such as the bot token, and takes the new key from .env. Accounts, servers and the activity log stay, and two-factor stays on: those people need a recovery code.
// Usage: npm run forget-secrets
import { createActivityLog } from "../activity.ts";
import { isInDocker, StartError } from "../config.ts";
import { createSecretBox, fits, keyFrom, lockWith } from "../secretBox.ts";
import { command, sure } from "./command.ts";

await command(async (db, { secretKey }) => {
  const box = createSecretBox(keyFrom(secretKey, 'take what is there out of .env, run "npm run make-key", then this again.'));
  if (fits(db, box) !== false) return "Specula can start with this SECRET_KEY, nothing was deleted.";
  const hit = () => db.prepare<[], number>("SELECT count(*) FROM twoFactor").pluck().get()!;
  const before = hit();
  const warning = before ? `${before === 1 ? "1 account has" : `${before} accounts have`} two-factor sign in on: no authenticator app will work for it any more, only recovery codes. ` : "";
  if (!(await sure(`Stop Specula first. This deletes the stored bot token and everything else the old SECRET_KEY locked, accounts and servers stay. ${warning}Type "yes" to go on: `))) throw new StartError("Nothing was deleted.");
  db.transaction(() => {
    const forgotten = db.prepare("DELETE FROM secrets RETURNING purpose").pluck().all();
    lockWith(db, box);
    if (forgotten.includes("botToken")) createActivityLog(db, Date.now).add("script", { kind: "discordTokenRemoved" });
  }).immediate();
  const after = hit() && `\nTwo-factor sign in stays on. Whoever has it on signs in with the password and a recovery code, then sets it up again in the account, which takes a second recovery code. Without them an admin resets it on the accounts page, for an owner only the main owner can. For the main owner "${isInDocker() ? "docker compose exec backend " : ""}npm run reset-password <name>" does.`;
  return `Done. Start Specula and enter the bot token again.${after || ""}`;
});
