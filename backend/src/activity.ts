import type { FastifyInstance } from "fastify";
import { ACTIVITY_GROUPS, ACTIVITY_PAGE, COUNT_FOR, COUNTED, GROUP_OF, inOrder, KEEP_DAYS, type Activity, type ActivityKind, type ActivityPage, type By, type Deed } from "../../shared/activity.ts";
import { commandText, unlinked } from "../../shared/activityText.ts";
import type { Db } from "./db.ts";
import type { Clock, Parts } from "./parts.ts";
import { createPlayerFinder } from "./playerPage.ts";

export type ActivityLog = {
  /** Writes one entry. Call it in the transaction of the change, so both happen or none. server is its id. Wrong passwords of ten minutes are one entry per account that counts them, apart for the sign in and for open sessions, and failed sign ins with unknown names are one for all. player is the id of the one it is about: names change. Gives the id of the entry. */
  add(by: By, deed: Deed, server?: string, player?: string): number;
  /** Writes into an entry of maintenance how many were kicked by now. */
  kicked(entry: number, count: number): void;
};

const KEPT = KEEP_DAYS * 86_400_000;

/** What a kind keeps beside itself. Nothing else gets into the log. */
const FIELDS = new Map<ActivityKind, string[]>([
  ["stopped", ["unclean"]],
  ["diskStopped", ["unclean"]],
  ["sessionEnded", ["browser", "system"]],
  ["accountAdded", ["account", "role"]],
  ["accountChanged", ["account", "parts", "role"]],
  ["accountRemoved", ["account"]],
  ["handedOver", ["account"]],
  ["ownerGiven", ["account"]],
  ["ownerTaken", ["account"]],
  ["ownerGivenUp", ["account"]],
  ["twoFactorReset", ["account"]],
  ["countdownPlanned", ["action", "seconds"]],
  ["countdownCancelled", ["action"]],
  ["crashRestart", ["on"]],
  ["diskStop", ["on"]],
  ["callSwitched", ["call", "on"]],
  ["maintenanceOn", ["kicked"]],
  ["maintenanceChanged", ["kicked"]],
  ["settingsSaved", ["tabs"]],
  ["command", ["text"]],
  ["banned", ["player", "reason", "lasts", "discord"]],
  ["kicked", ["player", "reason"]],
  ...(["commandSaved", "commandChanged", "commandRemoved"] as const).map((kind): [ActivityKind, string[]] => [kind, ["name"]]),
  ...(["unbanned", "banEnded", "listed", "unlisted", "accepted", "declined", "reportClosed", "minecraftNameSet", "deopped"] as const).map((kind): [ActivityKind, string[]] => [kind, ["player"]]),
  ["linkMade", ["direct", "uses", "lasts"]],
  ["linkEnded", ["account"]],
  ["joinedByLink", ["player", "account"]],
  ["modUploaded", ["file"]],
  ["modReplaced", ["file"]],
  ["modRemoved", ["file"]],
  ["modSwitched", ["file", "on"]],
  ["backupDeleted", ["of"]],
  ["backupDownloaded", ["of"]],
  ["backupRestored", ["of"]],
  ["restoreFailed", ["of"]],
]);

/** added hears of every entry, also of one that only counts up. */
export function createActivityLog(db: Db, clock: Clock, added = () => {}): ActivityLog {
  const forget = db.prepare("DELETE FROM activity WHERE at < ?");
  const serverName = db.prepare<[string], string>("SELECT name FROM servers WHERE id = ?").pluck();
  const insert = db.prepare("INSERT INTO activity (at, kind, account, name, server, serverName, details, count, player) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const SAME_TIME = "at > @since AND at <= @now AND kind = @kind";
  const earlier = db.prepare<[object], number | null>(`SELECT max(id) FROM activity WHERE ${SAME_TIME} AND account IS @account AND id <> @id`).pluck();
  const countUp = db.prepare(`UPDATE activity SET touched = 1 - touched, count = iif(id = @entry, coalesce(count, 1) + 1, count) WHERE ${SAME_TIME}`);
  const takeBack = db.prepare("DELETE FROM activity WHERE id = ?");
  const setKicked = db.prepare("UPDATE activity SET details = json_set(details, '$.kicked', CAST(? AS INTEGER)) WHERE id = ?");

  const add = db.transaction((by: By, given: Deed, server?: string, player?: string) => {
    const deed = given.kind === "command" ? { ...given, text: commandText(given.text) } : "name" in given ? { ...given, name: unlinked(given.name) } : given.kind === "banned" || given.kind === "kicked" ? { ...given, reason: unlinked(given.reason) } : given;
    const now = clock();
    const counted = COUNTED.has(deed.kind);
    const { id: account, name } = typeof by === "string" ? { id: null, name: by } : by;
    const details = Object.fromEntries((FIELDS.get(deed.kind) ?? []).map((field) => [field, (deed as Record<string, unknown>)[field]]));
    forget.run(now - KEPT);
    const write = (length = 0) => insert.run(now, deed.kind, account, name, server ?? null, server === undefined ? null : (serverName.get(server) ?? server), JSON.stringify(details).padEnd(length), counted ? 1 : null, player ?? null).lastInsertRowid as number;
    if (!counted) return write();
    // The time of a sign in would tell whether the name exists, so every try writes the same pages of the file: a new entry of the same size that goes again, and each one that counts now, also those of others.
    const id = write(100 - name.length - (account?.length ?? 0));
    const when = { id, account, kind: deed.kind, now, since: now - COUNT_FOR };
    const entry = earlier.get(when) ?? null;
    countUp.run({ ...when, entry });
    takeBack.run(id);
    return entry ?? write();
  });

  forget.run(clock() - KEPT);
  return {
    add(...entry) {
      const id = add.immediate(...entry);
      added();
      return id;
    },
    kicked(entry, count) {
      setKicked.run(count, entry);
      added();
    },
  };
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
type Row = { id: number; at: number; kind: ActivityKind; account: string | null; name: string; server: string | null; serverName: string | null; details: string; count: number | null; player: string | null };

/** leads: whether the name in this entry leads to a page of the one it is about. */
const shown = ({ id, at, kind, account, name, server, serverName, details, count, player }: Row, leads: (server: string, name: string, player: string | null) => boolean) => {
  const deed = JSON.parse(details) as { player?: string };
  return { ...deed, ...(deed.player !== undefined && { playerThere: server !== null && leads(server, deed.player, player) }), ...(count !== null && { count }), kind, id: String(id), at, by: account === null ? name : { id: account, name }, server: server === null ? null : { id: server, name: serverName } } as Activity;
};

function pageOf({ db, clock }: Pick<Parts, "db" | "clock">, { server, person, groups, before }: Asked): ActivityPage {
  const since = clock() - KEPT;
  const find = createPlayerFinder({ db, clock });
  const found = new Map<string, string | null>();
  const leads = (server: string, name: string, player: string | null) => {
    const key = `${server}/${name}`;
    if (!found.has(key)) found.set(key, find(server, name, "manage"));
    const uuid = found.get(key)!;
    return uuid !== null && (player === null || player === uuid);
  };
  const kinds = groups !== undefined && Object.entries(GROUP_OF).flatMap(([kind, group]) => (groups.split(",").includes(group) ? [`'${kind}'`] : []));
  const rules = [
    // The plus keeps SQLite from sorting by time first.
    "+at >= @since",
    before !== undefined && "id < @before",
    server !== undefined && "server = @server",
    person !== undefined && "account = @person",
    kinds && `kind IN (${kinds.join()})`,
  ].filter(Boolean);
  const rows = db.prepare<[object], Row>(`SELECT * FROM activity WHERE ${rules.join(" AND ")} ORDER BY id DESC LIMIT ${ACTIVITY_PAGE + 1}`).all({ since, before: Number(before), server, person });
  return {
    entries: rows.slice(0, ACTIVITY_PAGE).map((row) => shown(row, leads)),
    more: rows.length > ACTIVITY_PAGE,
    // The name is that of the newest entry, as for the servers.
    people: inOrder(
      db
        .prepare<[number], { id: string; name: string; removed: number; last: number }>("SELECT account AS id, name, account NOT IN (SELECT id FROM accounts) AS removed, max(at) AS last FROM activity WHERE account IS NOT NULL AND at >= ? GROUP BY account")
        .all(since)
        .map((person) => ({ ...person, removed: person.removed === 1 })),
    ),
    servers: db.prepare<[number], { id: string; name: string }>("SELECT server AS id, (SELECT serverName FROM activity WHERE server = one.server ORDER BY id DESC LIMIT 1) AS name FROM activity AS one WHERE server IS NOT NULL AND at >= ? GROUP BY server ORDER BY min(id)").all(since),
  };
}

export function activity(app: FastifyInstance, parts: Parts) {
  app.get<{ Querystring: Asked }>("/api/activity", { config: { access: "admin" }, schema: ASKED }, async ({ query }) => pageOf(parts, query));
}
