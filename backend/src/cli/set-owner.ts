// For when the main owner is gone for good: makes an overall admin or another owner the main owner, the old one becomes another owner. Specula can keep running.
// Usage: npm run set-owner <name>
import { createActivityLog } from "../activity.ts";
import { accountOf } from "../auth/gate.ts";
import { StartError } from "../config.ts";
import { passOn } from "../owners.ts";
import { accountCommand, sure } from "./command.ts";

await accountCommand("set-owner", async (db, find) => {
  const read = () => {
    const id = db.prepare<[], string>("SELECT account FROM owner").pluck().get();
    if (id === undefined) throw new StartError("Specula has no main owner yet: open it in a browser and finish the setup.");
    const next = find();
    if (next.owner) throw new StartError(`${next.name} is the main owner already.`);
    if (!next.admin) throw new StartError(`${next.name} is no overall admin, and only one of those can become the main owner.`);
    return { next, old: accountOf(db, id)! };
  };
  const { next, old } = read();
  const warning = next.ownPassword ? "" : ` Someone else set the password of ${next.name} and can sign in as the main owner until ${next.name} changes it.`;
  if (!(await sure(`This makes ${next.name} the main owner in place of ${old.name}, who stays an owner, but not the main one.${warning} Type "yes" to go on: `))) throw new StartError('Nothing was changed. It needs a "yes", typed in a terminal.');
  db.transaction(() => {
    // Again: the answer can take long.
    const now = read();
    if (now.next.id !== next.id || now.old.id !== old.id || now.next.ownPassword !== next.ownPassword) throw new StartError("The accounts changed meanwhile, nothing was changed here. Try again.");
    passOn(db, next.id, old.id);
    createActivityLog(db, Date.now).add("script", { kind: "handedOver", account: next.name });
  }).immediate();
  return `Done. ${next.name} is the main owner now, ${old.name} is still an owner, but not the main one.${warning}`;
});
