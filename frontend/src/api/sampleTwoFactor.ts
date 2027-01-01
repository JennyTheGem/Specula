import { readSetupCode } from "../../../shared/setupCode.ts";
import { codeKind } from "../codeKind";
import { ApiError } from "./confirm";

const MINUTE = 60_000;
/** How long the code may take after the right password. */
export const TICKET = 5 * MINUTE;
const TICKET_TRIES = 5;
const FREE = 5;
const LONGEST = 60 * MINUTE;

type Ticket = { account: string; endsAt: number; wrong: number };

/** Plays two-factor as tickets.ts, twoFactor.ts and limits.ts in the backend. Any 6 digits are right once, 000000 never. Any recovery code is right once. missed: a ticket ended without a right code. */
export function createSampleTwoFactor(first: string[], missed: (account: string) => void) {
  /** Who has it on, and the codes they used. */
  const used = new Map(first.map((id) => [id, new Set<string>()]));
  const counters = new Map<string, { wrong: number; last: number }>();
  let ticket: Ticket | null = null;
  /** What wrong codes of the last ticket say about the clock. */
  let clockOff = 0;

  const drop = () => {
    const old = ticket;
    ticket = null;
    if (old) missed(old.account);
  };

  return {
    isOn: (id: string) => used.has(id),
    set(id: string, on: boolean) {
      if (!on) used.delete(id);
      else if (!used.has(id)) used.set(id, new Set());
    },
    /** place: where wrong codes count, an account at its sign in or an open session. Fails while the next one does not count. */
    begin(place: string, typed: string) {
      const counter = counters.get(place);
      if (!counter || counter.wrong < FREE || codeKind(typed) === "recovery") return;
      const left = counter.last + Math.min(MINUTE * 2 ** (counter.wrong - FREE), LONGEST) - Date.now();
      if (left > 0) throw new ApiError("wait", left);
    },
    /** Null when it does not count, else what uses it up. */
    find(id: string, typed: string) {
      const code = readSetupCode(typed);
      const codes = used.get(id);
      if (!codes || !codeKind(typed) || code === "000000" || codes.has(code)) return null;
      return () => void codes.add(code);
    },
    wrong(place: string, typed: string) {
      if (codeKind(typed) !== "recovery") counters.set(place, { wrong: (counters.get(place)?.wrong ?? 0) + 1, last: Date.now() });
    },
    finished: (place: string) => void counters.delete(place),
    openTicket(account: string, lasts = TICKET, off = 0) {
      drop();
      clockOff = off;
      ticket = { account, endsAt: Date.now() + lasts, wrong: 0 };
      return { status: "code" as const, expiresIn: lasts };
    },
    /** Whose code is waited for. Fails with expired when the password has to be typed again. */
    ticketOf() {
      if (ticket && (ticket.endsAt <= Date.now() || !used.has(ticket.account))) drop();
      if (!ticket) throw new ApiError("expired");
      return ticket.account;
    },
    wrongTicket() {
      if (ticket && ++ticket.wrong >= TICKET_TRIES) drop();
    },
    clockOff: () => clockOff,
    useTicket: () => void (ticket = null),
    /** The password of this account is another one now. */
    endTicket(account: string) {
      if (ticket?.account === account) drop();
    },
  };
}
