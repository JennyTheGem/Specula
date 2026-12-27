import type { FastifyInstance } from "fastify";
import { ACTIVITY_GROUPS, ACTIVITY_PAGE, GROUP_OF, KEEP_DAYS, type Activity, type ActivityKind, type ActivityPage, type By, type Deed } from "../../shared/activity.ts";
import type { Db } from "./db.ts";
import type { Clock, Parts } from "./parts.ts";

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

const GROUP = `(${ACTIVITY_GROUPS.join("|")})`;
/** Left out means all. groups with commas between them, before is an id. */
const ASKED = {
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: {
      server: { type: "string", maxLength: 100 },
      person: { type: "string", maxLength: 100 },
      groups: { type: "string", pattern: `^(${GROUP}(,${GROUP})*)?$` },
      before: { type: "string", pattern: "^\\d{1,15}$" },
    },
  },
};
type Asked = { server?: string; person?: string; groups?: string; before?: string };
type Row = { id: number; at: number; kind: ActivityKind; account: string | null; name: string; server: string | null; serverName: string | null; details: string };

/** Nobody knows yet which players have a page, so playerThere is left out. */
const shown = ({ id, at, kind, account, name, server, serverName, details }: Row) =>
  ({ ...JSON.parse(details), kind, id: String(id), at, by: account === null ? name : { name }, server: server === null ? null : { id: server, name: serverName } }) as Activity;

function pageOf(db: Db, since: number, { server, person, groups, before }: Asked): ActivityPage {
  const kinds = groups !== undefined && Object.entries(GROUP_OF).flatMap(([kind, group]) => (groups.split(",").includes(group) ? [`'${kind}'`] : []));
  const rules = [
    // The plus keeps SQLite from sorting by time first.
    "+at >= @since",
    before !== undefined && "id < @before",
    server !== undefined && "server = @server",
    person !== undefined && "name = @person AND account IS NOT NULL",
    kinds && `kind IN (${kinds.join()})`,
  ].filter(Boolean);
  const found = db.prepare<[object], Row>(`SELECT * FROM activity WHERE ${rules.join(" AND ")} ORDER BY id DESC LIMIT ${ACTIVITY_PAGE + 1}`).all({ since, before: Number(before), server, person });
  return {
    entries: found.slice(0, ACTIVITY_PAGE).map(shown),
    more: found.length > ACTIVITY_PAGE,
    people: db.prepare<[number], string>("SELECT DISTINCT name FROM activity WHERE account IS NOT NULL AND at >= ?").pluck().all(since).sort((a, b) => a.localeCompare(b)),
    // The newest name of each.
    servers: db.prepare<[number], { id: string; name: string }>("SELECT server AS id, (SELECT serverName FROM activity WHERE server = one.server ORDER BY id DESC LIMIT 1) AS name FROM activity AS one WHERE server IS NOT NULL AND at >= ? GROUP BY server ORDER BY min(id)").all(since),
  };
}

export function activity(app: FastifyInstance, { db, clock }: Parts) {
  app.get<{ Querystring: Asked }>("/api/activity", { config: { access: "admin" }, schema: ASKED }, async ({ query }) => pageOf(db, clock() - KEPT, query));
}
