import { createHash } from "node:crypto";
import type { Db } from "../db.ts";
import { LASTS, newToken } from "../http/cookies.ts";
import type { Parts } from "../parts.ts";
import { isOn, SETUP } from "./twoFactor.ts";

/** So many wrong codes end a ticket. */
export const TICKET_TRIES = 5;

const hashOf = (token: string) => createHash("sha256").update(token).digest();

/** The right password, waiting for its code. */
export type Ticket = { tokenHash: Buffer; account: string; name: string; passwordHash: string; endsAt: number; wrong: number };
const TICKETS = "SELECT tokenHash, account, name, passwordHash, endsAt, wrong FROM tickets JOIN accounts ON accounts.id = account";
// Further away than its whole time: the clock was set back.
const isOver = ({ endsAt }: Ticket, now: number) => endsAt <= now || endsAt > now + LASTS.ticket;

/** Null when it is over, or when the password is another one by now. */
export function readTicket({ db, clock }: Parts, token: string | null): Ticket | null {
  const ticket = token === null ? undefined : db.prepare<[Buffer], Ticket>(`${TICKETS} WHERE tokenHash = ?`).get(hashOf(token));
  if (!ticket || isOver(ticket, clock()) || !isOn(db, ticket.account)) return null;
  return db.prepare("SELECT 1 FROM accounts WHERE id = ? AND hash = ?").get(ticket.account, ticket.passwordHash) ? ticket : null;
}

/** passwordHash: the one that was checked. before: the token this browser had, its ticket ends. */
export function makeTicket(parts: Parts, account: string, passwordHash: string, before: string | null): string {
  const { db, clock } = parts;
  const old = before === null ? undefined : db.prepare<[Buffer], Ticket>(`${TICKETS} WHERE tokenHash = ?`).get(hashOf(before));
  if (old) dropTicket(parts, old);
  const token = newToken();
  db.prepare("INSERT INTO tickets (tokenHash, account, passwordHash, endsAt, wrong) VALUES (?, ?, ?, ?, 0)").run(hashOf(token), account, passwordHash, clock() + LASTS.ticket);
  return token;
}

/** It ends without a right code, so the log tells: whoever had it knows the password. */
function dropTicket(parts: Parts, ticket: Ticket) {
  parts.db.prepare("DELETE FROM tickets WHERE tokenHash = ?").run(ticket.tokenHash);
  parts.log.add({ id: ticket.account, name: ticket.name }, { kind: "codeMissing" });
}

export function countWrongCode(parts: Parts, ticket: Ticket) {
  if (ticket.wrong + 1 >= TICKET_TRIES) dropTicket(parts, ticket);
  else parts.db.prepare("UPDATE tickets SET wrong = wrong + 1 WHERE tokenHash = ?").run(ticket.tokenHash);
}

export const useTicket = (db: Db, ticket: Ticket) => void db.prepare("DELETE FROM tickets WHERE tokenHash = ?").run(ticket.tokenHash);

/** Clears what ran out. Nobody comes back for such a ticket, so this has to run by itself for the log to tell. */
export function clearOld(parts: Parts) {
  const { db, clock, sessions } = parts;
  const find = () => db.prepare<[], Ticket>(TICKETS).all().filter((ticket) => isOver(ticket, clock()));
  const waiting = (what: string) => db.prepare<[object], number>(`${what} FROM twoFactorSetups WHERE startedAt <= @now - ${SETUP} OR startedAt > @now`);
  if (!find().length && !waiting("SELECT 1").get({ now: clock() })) return;
  sessions.change(() => {
    for (const ticket of find()) dropTicket(parts, ticket);
    waiting("DELETE").run({ now: clock() });
  });
}
