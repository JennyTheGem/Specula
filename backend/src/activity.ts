import { KEEP_DAYS, type ActivityKind, type By, type Deed } from "../../shared/activity.ts";
import type { Db } from "./db.ts";
import type { Clock } from "./parts.ts";

/** Who did it. An account with its id, because its name stays as text when it is removed. */
export type Doer = { id: string; name: string } | Extract<By, string>;

export type ActivityLog = {
  /** Writes one entry. Call it in the transaction of the change, so both happen or none. server is its id. Of failed sign ins only one stays per account in 10 minutes, and one for all unknown names. */
  add(by: Doer, deed: Deed, server?: string): void;
};

const KEPT = KEEP_DAYS * 86_400_000;
const FAILED_AGAIN = 10 * 60_000;

/** What a kind keeps beside itself. Nothing else gets into the log. */
const FIELDS = new Map<ActivityKind, string[]>([
  ["sessionEnded", ["browser", "system"]],
  ["accountAdded", ["account"]],
  ["accountChanged", ["account", "parts"]],
  ["accountRemoved", ["account"]],
  ["handedOver", ["account"]],
  ["countdownPlanned", ["action", "seconds"]],
  ["countdownCancelled", ["action"]],
  ["crashRestart", ["on"]],
  ["maintenanceOn", ["kicked"]],
  ["maintenanceChanged", ["kicked"]],
  ["settingsSaved", ["tabs"]],
  ...(["unbanned", "banEnded", "listed", "unlisted", "accepted", "declined", "minecraftNameSet"] as const).map((kind): [ActivityKind, string[]] => [kind, ["player"]]),
  ["backupDeleted", ["of"]],
  ["backupDownloaded", ["of"]],
]);
/** They hold what people typed, which can be a secret. The first call that needs one brings its rule from frontend/src/api/sampleActivity.ts along (commandText, unlinked). */
const TYPED = new Set<ActivityKind>(["command", "commandSaved", "commandChanged", "commandRemoved", "kicked", "banned"]);

export function createActivityLog(db: Db, clock: Clock): ActivityLog {
  const forget = db.prepare("DELETE FROM activity WHERE at < ?");
  const serverName = db.prepare<[string], string>("SELECT name FROM servers WHERE id = ?").pluck();
  const insert = db.prepare("INSERT INTO activity (at, kind, account, name, server, serverName, details) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const takeBack = db.prepare("DELETE FROM activity WHERE id = @id AND EXISTS (SELECT 1 FROM activity WHERE at > @since AND at <= @now AND kind = 'signInFailed' AND account IS @account AND id <> @id)");

  const add = db.transaction((by: Doer, deed: Deed, server?: string) => {
    if (TYPED.has(deed.kind)) throw new Error(`${deed.kind} has no rule yet for what may be in the log`);
    const now = clock();
    const { id: account, name } = typeof by === "string" ? { id: null, name: by } : by;
    const details = Object.fromEntries((FIELDS.get(deed.kind) ?? []).map((field) => [field, (deed as Record<string, unknown>)[field]]));
    forget.run(now - KEPT);
    const id = insert.run(now, deed.kind, account, name, server ?? null, server === undefined ? null : (serverName.get(server) ?? server), JSON.stringify(details)).lastInsertRowid;
    // Written first in any case: a sign in that answers sooner, without a write, would tell whether the name exists.
    if (deed.kind === "signInFailed") takeBack.run({ id, account, now, since: now - FAILED_AGAIN });
  });

  forget.run(clock() - KEPT);
  return { add: (...entry) => void add.immediate(...entry) };
}
