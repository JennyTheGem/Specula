// For when the SECRET_KEY is lost: deletes what it locked, such as the bot token, and takes the new key from .env. Accounts, servers and the activity log stay.
// Usage: npm run forget-secrets
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { createActivityLog } from "../activity.ts";
import { readConfig, StartError } from "../config.ts";
import { openExisting } from "../db.ts";
import { createSecretBox, fits, keyFrom, lockWith } from "../secretBox.ts";

async function sure(question: string) {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  try {
    // Without anyone to answer the question would wait for ever.
    return (await Promise.race([lines.question(question), new Promise<string>((resolve) => lines.once("close", () => resolve("")))])).trim() === "yes";
  } finally {
    lines.close();
  }
}

async function forget() {
  const config = readConfig(process.env);
  const box = createSecretBox(keyFrom(config.secretKey, 'take what is there out of .env, run "npm run make-key", then this again.'));
  const db = openExisting(join(config.dataDir, "specula.db"));
  try {
    if (fits(db, box) !== false) return "Specula can start with this SECRET_KEY, nothing was deleted.";
    if (!(await sure('Stop Specula first. This deletes the stored bot token and everything else the old SECRET_KEY locked, accounts and servers stay. Type "yes" to go on: '))) throw new StartError("Nothing was deleted.");
    db.transaction(() => {
      const forgotten = db.prepare("DELETE FROM secrets RETURNING purpose").pluck().all();
      lockWith(db, box);
      if (forgotten.includes("botToken")) createActivityLog(db, Date.now).add("script", { kind: "discordTokenRemoved" });
    }).immediate();
    return "Done. Start Specula and enter the bot token again.";
  } finally {
    db.close();
  }
}

try {
  console.log(await forget());
} catch (error) {
  if (!(error instanceof StartError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
