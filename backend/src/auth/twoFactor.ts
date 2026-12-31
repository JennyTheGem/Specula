import { createHash, randomInt } from "node:crypto";
import { readSetupCode, SETUP_LETTERS } from "../../../shared/setupCode.ts";
import type { Db } from "../db.ts";
import type { Parts } from "../parts.ts";
import type { Code } from "./limits.ts";
import { newSecret, stepOf } from "./totp.ts";

/** How long a new secret waits for its first code. */
export const SETUP = 10 * 60_000;
export const RECOVERY_CODES = 10;
const RECOVERY_LENGTH = 16;

// What writes here runs inside sessions.change.

type Person = { id: string; name: string };
const hashOf = (text: string) => createHash("sha256").update(text).digest();

/** Never read from whether a secret is there: a lost key would turn it off for everyone. */
export const isOn = (db: Db, account: string) => db.prepare("SELECT 1 FROM twoFactor WHERE account = ?").get(account) !== undefined;
export const codesLeft = (db: Db, account: string) => db.prepare<[string], number>("SELECT count(*) FROM recoveryCodes WHERE account = ?").pluck().get(account)!;

const PURPOSE = { on: "twoFactor", waiting: "twoFactorSetup" };
type Which = keyof typeof PURPOSE;
const purposeOf = (which: Which, account: string) => `${PURPOSE[which]} ${account}`;
/** Null when it is gone or was locked with another key. */
function secretOf({ db, secrets }: Parts, which: Which, account: string): Buffer | null {
  const purpose = purposeOf(which, account);
  const sealed = db.prepare<[string], Buffer>("SELECT sealed FROM secrets WHERE purpose = ?").pluck().get(purpose);
  try {
    return sealed ? Buffer.from(secrets.open(sealed, purpose), "base64") : null;
  } catch {
    return null;
  }
}
function keepSecret({ db, secrets }: Parts, which: Which, account: string, secret: Buffer) {
  const purpose = purposeOf(which, account);
  db.prepare("INSERT INTO secrets (purpose, sealed) VALUES (?, ?) ON CONFLICT DO UPDATE SET sealed = excluded.sealed").run(purpose, secrets.seal(secret.toString("base64"), purpose));
}

const RECOVERY = new RegExp(`^[${SETUP_LETTERS}]{${RECOVERY_LENGTH}}$`);
/** What someone typed, by its form. */
export const kindOf = (typed: string): Code => (RECOVERY.test(readSetupCode(typed)) ? "recovery" : "app");

/** Null when the code does not count. Else what uses it up: call it in the same change. */
export function findCode(parts: Parts, { id, name }: Person, typed: string): (() => void) | null {
  const { db, clock, log } = parts;
  const text = readSetupCode(typed);
  if (kindOf(typed) === "recovery") {
    const hash = hashOf(text);
    if (!db.prepare("SELECT 1 FROM recoveryCodes WHERE account = ? AND hash = ?").get(id, hash)) return null;
    return () => {
      db.prepare("DELETE FROM recoveryCodes WHERE account = ? AND hash = ?").run(id, hash);
      log.add({ id, name }, { kind: "recoveryCodeUsed" });
    };
  }
  const last = db.prepare<[string], number>("SELECT lastStep FROM twoFactor WHERE account = ?").pluck().get(id);
  const secret = secretOf(parts, "on", id);
  const step = last === undefined || !secret ? null : stepOf(secret, text, clock(), last);
  return step === null ? null : () => void db.prepare("UPDATE twoFactor SET lastStep = ? WHERE account = ?").run(step, id);
}

/** New recovery codes in the form people read. The old ones end. */
export function makeRecoveryCodes(db: Db, account: string): string[] {
  const codes = Array.from({ length: RECOVERY_CODES }, () => Array.from({ length: RECOVERY_LENGTH }, () => SETUP_LETTERS[randomInt(SETUP_LETTERS.length)]).join(""));
  db.prepare("DELETE FROM recoveryCodes WHERE account = ?").run(account);
  for (const code of codes) db.prepare("INSERT INTO recoveryCodes (account, hash) VALUES (?, ?)").run(account, hashOf(code));
  return codes.map((code) => code.match(/.{4}/g)!.join("-"));
}

/** A new secret that counts for nothing until its first right code. It takes the place of one that waits already. */
export function startWaiting(parts: Parts, account: string, session: string): Buffer {
  const secret = newSecret();
  parts.db.prepare("INSERT INTO twoFactorSetups (account, session, startedAt) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET session = excluded.session, startedAt = excluded.startedAt").run(account, session, parts.clock());
  keepSecret(parts, "waiting", account, secret);
  return secret;
}

/** Turns it on with the secret that waits for this session, or takes that one from now on. The codes to show once, null for a wrong code, "over" when nothing waits here. */
export function finishWaiting(parts: Parts, account: string, session: string, typed: string): string[] | null | "over" {
  const { db, clock } = parts;
  const startedAt = db.prepare<[string, string], number>("SELECT startedAt FROM twoFactorSetups WHERE account = ? AND session = ?").pluck().get(account, session);
  const secret = secretOf(parts, "waiting", account);
  const now = clock();
  if (startedAt === undefined || !secret || now < startedAt || now >= startedAt + SETUP) return "over";
  const step = stepOf(secret, readSetupCode(typed), now, -1);
  if (step === null) return null;
  db.prepare("INSERT INTO twoFactor (account, lastStep) VALUES (?, ?) ON CONFLICT DO UPDATE SET lastStep = excluded.lastStep").run(account, step);
  keepSecret(parts, "on", account, secret);
  db.prepare("DELETE FROM twoFactorSetups WHERE account = ?").run(account);
  return makeRecoveryCodes(db, account);
}

/** Also for the commands. Says whether it was on. The secrets and recovery codes go along. */
export function turnOff(db: Db, account: string): boolean {
  db.prepare("DELETE FROM twoFactorSetups WHERE account = ?").run(account);
  return db.prepare("DELETE FROM twoFactor WHERE account = ?").run(account).changes > 0;
}
