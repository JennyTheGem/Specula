/** A dangerous action, and the password was typed too long ago: api.confirmPassword, then again. */
export class ConfirmError extends Error {
  readonly code = "confirm";
  constructor() {
    super("The password is needed again");
  }
}

/** A hand over to someone whose password was last set by someone else, see Account.ownPassword. */
export class NotOwnPasswordError extends Error {
  readonly code = "notOwnPassword";
  constructor() {
    super("Someone else set this account's password");
  }
}

/** Someone else knows the password of the signed-in account, see Account.ownPassword: nothing works before the person chose their own. */
export class MustChangePasswordError extends Error {
  readonly code = "mustChangePassword";
  constructor() {
    super("The password has to be changed first");
  }
}

/** The new password is the old one. */
export class SamePasswordError extends Error {
  readonly code = "same";
  constructor() {
    super("This is the current password");
  }
}

/** A start with an older version than the world ran on: versionChange in shared/minecraftVersions.ts. */
export class TooOldError extends Error {
  readonly code = "tooOld";
  constructor() {
    super("The version is older than the world");
  }
}

/** This version of Specula cannot do it yet, so trying again does not help. */
export class NotBuiltError extends Error {
  readonly code = "notBuilt";
  constructor() {
    super("The backend cannot do this yet");
  }
}

const REFUSALS = ["invalid", "tooCommon", "signedOut", "expired", "otherAccount", "forbidden", "unknown", "noSuchPlayer", "taken", "portsFull", "running", "notRunning", "starting", "full", "linksOff", "wait", "busy", "mojangDown", "noDocker", "noLine", "noAnswer", "mayHaveRun", "notTaken", "banned", "offline", "gone"] as const;
/** Why a call failed. unreachable: no connection. late: no answer in time. broken: an answer that is not from Specula. failed: Specula had an error itself, or gave a reason this page does not know. expired: the code of a sign in came too late, the password is needed again. otherAccount: the form was opened for someone else than who is signed in now, and nothing was changed. The rest is what the backend refuses. */
export type ApiErrorCode = (typeof REFUSALS)[number] | "unreachable" | "late" | "broken" | "failed";

/** Every failed call that has no error of its own above. waitFor: how many ms until the next try counts, only with `wait`. player: whom it is about, when the call named several. */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly waitFor: number;
  readonly player?: string;
  constructor(code: ApiErrorCode, waitFor = 0, player?: string) {
    super(code);
    this.code = code;
    this.waitFor = waitFor;
    this.player = player;
  }
}

const OWN = new Map<unknown, () => Error>([
  ["confirm", () => new ConfirmError()],
  ["mustChangePassword", () => new MustChangePasswordError()],
  ["notOwnPassword", () => new NotOwnPasswordError()],
  ["same", () => new SamePasswordError()],
  ["tooOld", () => new TooOldError()],
]);

/** The error for what the backend answered. */
export function errorOf(answer: unknown): Error {
  const { error, waitFor, player } = Object(answer) as { error?: unknown; waitFor?: unknown; player?: unknown };
  const own = OWN.get(error);
  if (own) return own();
  return new ApiError(REFUSALS.find((code) => code === error) ?? "failed", error === "wait" && typeof waitFor === "number" && waitFor > 0 ? waitFor : 0, typeof player === "string" ? player : undefined);
}
