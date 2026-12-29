// For when a password is lost, also the owner's: gives the account a random one and signs it out everywhere. Specula can keep running.
// Usage: npm run reset-password <name>
import { randomInt } from "node:crypto";
import { accountChanged } from "../../../shared/activity.ts";
import { SETUP_LETTERS } from "../../../shared/setupCode.ts";
import { createActivityLog } from "../activity.ts";
import { createPasswords } from "../auth/passwords.ts";
import { createSessions } from "../auth/sessions.ts";
import { accountCommand } from "./command.ts";

const LENGTH = 20;

await accountCommand("reset-password", async (db, find) => {
  const { name } = find();
  const password = Array.from({ length: LENGTH }, () => SETUP_LETTERS[randomInt(SETUP_LETTERS.length)]).join("");
  const hash = await createPasswords().hash(password, "known");
  createSessions(db, Date.now).change(({ end, forget }) => {
    // Again: the hash was slow.
    const account = find();
    db.prepare("UPDATE accounts SET hash = ?, ownPassword = 0 WHERE id = ?").run(hash, account.id);
    end({ account: account.id });
    forget(account.id);
    createActivityLog(db, Date.now).add("script", accountChanged(account.name, ["password"], account));
  });
  return `The new password of ${name} is ${password}\nSign in with it, Specula then asks for an own one.`;
});
