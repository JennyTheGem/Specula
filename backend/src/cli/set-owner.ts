// For when the owner is gone for good: makes an admin the owner, the old one stays an admin. Specula can keep running.
// Usage: npm run set-owner <name>
import { createActivityLog } from "../activity.ts";
import { accountOf } from "../auth/gate.ts";
import { StartError } from "../config.ts";
import { accountCommand, sure } from "./command.ts";

await accountCommand("set-owner", async (db, find) => {
  const read = () => {
    const id = db.prepare<[], string>("SELECT account FROM owner").pluck().get();
    if (id === undefined) throw new StartError("Specula has no owner yet: open it in a browser and finish the setup.");
    const next = find();
    if (next.owner) throw new StartError(`${next.name} is the owner already.`);
    if (!next.admin) throw new StartError(`${next.name} is no overall admin, and only one of those can become the owner.`);
    return { next, old: accountOf(db, id)! };
  };
  const { next, old } = read();
  const warning = next.ownPassword ? "" : ` Someone else set the password of ${next.name} and can sign in as the owner until ${next.name} changes it.`;
  if (!(await sure(`This makes ${next.name} the owner in place of ${old.name}, who stays an admin.${warning} Type "yes" to go on: `))) throw new StartError('Nothing was changed. It needs a "yes", typed in a terminal.');
  db.transaction(() => {
    // Again: the answer can take long.
    const now = read();
    if (now.next.id !== next.id || now.old.id !== old.id || now.next.ownPassword !== next.ownPassword) throw new StartError("The accounts changed meanwhile, nothing was changed here. Try again.");
    db.prepare("UPDATE owner SET account = ? WHERE id = 1").run(next.id);
    // While they were the owner it counted for nothing, so it can be 0.
    db.prepare("UPDATE accounts SET admin = 1 WHERE id = ?").run(old.id);
    createActivityLog(db, Date.now).add("script", { kind: "handedOver", account: next.name });
  }).immediate();
  return `Done. ${next.name} is the owner now, ${old.name} is an admin.${warning}`;
});
