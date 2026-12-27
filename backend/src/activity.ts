import type { By, Deed } from "../../shared/activity.ts";
import type { Db } from "./db.ts";
import type { Clock } from "./parts.ts";

/** Who did it. An account with its id, because its name stays as text when it is removed. "script" is a command on the machine. */
export type Doer = { id: string; name: string } | Extract<By, string> | "script";

export type ActivityLog = {
  /** Writes one entry. Call it in the transaction of the change, so both happen or none. server is its id. */
  add(by: Doer, deed: Deed, server?: string): void;
};

/** Writes nothing yet. */
export function createActivityLog(_db: Db, _clock: Clock): ActivityLog {
  return { add() {} };
}
