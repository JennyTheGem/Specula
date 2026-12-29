import { isIP } from "node:net";
import type { Clock } from "../parts.ts";

/** Who tries a password. A sign in from a known browser counts for that browser only, one from an open session for that session only, but all of one account take turns. account alone: a hash for someone else. It has a turn of its own, or a copy of a session could hold up every check of the person with it. A stranger names no account, or they could hold up the person and see when they sign in. */
export type Who = { address: string; name: string } | { knownBrowser: string; account: string } | { session: string; account: string } | { account: string };

/** How a try ended. wrong: stays counted. right: the password was right, but the sign in goes on. finished: signed in, which also clears the counter of the account, or of the known browser it came from, or confirmed, which clears the session's. none: no try at all, such as a full queue or an error of scrypt. */
export type Outcome = "wrong" | "right" | "finished" | "none";

export type Try =
  /** Not let in: no done. In ms, never 0. */
  | { waitFor: number; done?: never }
  /** Let in and already counted as wrong. Call done once, in any case: until then the next one of this address or account waits, at most LOST. over: that was the last wrong one, the session has to end. */
  | { waitFor: 0; done(outcome: Outcome): { over: boolean } };

export type Limits = {
  /** Lets a try in or not, and counts it in the same step. Call it before every scrypt, also one that only hashes, or one account fills the queue for everyone. */
  begin(who: Who): Try;
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** How many counters of each kind are kept. */
export const MOST = 10_000;
/** A try whose done never came counts as wrong and holds up the next one only this long. */
export const LOST = MINUTE;
const FORGOTTEN = 24 * 60 * MINUTE;
/** So many wrong ones in a row end a session. */
const LAST = 20;
/** With fewer wrong ones than this an address waits for an account at most from its own last one. */
const FEW = 3;

/** How many wrong ones are free. After them the wait starts at a second and doubles up to longest. */
type Rule = { free: number; longest: number };
const ONE: Rule = { free: 5, longest: 5 * MINUTE };
const NET: Rule = { free: 50, longest: 5 * MINUTE };
const ACCOUNT: Rule = { free: 10, longest: 30 * SECOND };

/** last: when the last wrong one was. */
type Counter = { wrong: number; last: number };

/** For every key that is kept: V8 keeps the whole text in memory behind a piece of it. */
const copyOf = (piece: string) => Buffer.from(piece).toString();
/** The name as it is counted. */
const shortOf = (name: string) => copyOf(name.slice(0, 100).toLowerCase());

/** Counts in memory. steady is the monotonic clock. */
export function createLimits(steady: Clock): Limits {
  // The one whose last try is oldest comes first. Each kind on its own, or invented names push out the addresses, which then count as fresh.
  const kept = { session: new Map<string, Counter>(), browser: new Map<string, Counter>(), address: new Map<string, Counter>(), net: new Map<string, Counter>(), name: new Map<string, Counter>() };
  /** The try of each address and account, and the hash of each account, that has no answer yet. */
  const running = new Map<string, { since: number }>();

  const find = (counters: Map<string, Counter>, key: string, now: number): Counter => {
    const found = counters.get(key);
    return found && now - found.last < FORGOTTEN ? found : { wrong: 0, last: -Infinity };
  };
  const waitOf = ({ wrong, last }: Counter, { free, longest }: Rule, now: number) =>
    wrong < free ? 0 : last + Math.min(SECOND * 2 ** (wrong - free), longest) - now;

  return {
    begin(who) {
      const now = steady();
      // The first one is whoever tries.
      const rules: [counters: Map<string, Counter>, key: string, rule: Rule][] = [];
      let turn: string;
      if ("address" in who) {
        const { one, net } = placesOf(who.address);
        turn = `address ${one}`;
        rules.push([kept.address, one, ONE], [kept.name, shortOf(who.name), ACCOUNT]);
        if (net) rules.push([kept.net, net, NET]);
      } else {
        turn = `account ${who.account}`;
        if ("session" in who) rules.push([kept.session, who.session, ONE]);
        else if ("knownBrowser" in who) rules.push([kept.browser, who.knownBrowser, ONE]);
        else turn = `hash ${who.account}`;
      }
      const used = rules.map(([counters, key, rule]) => ({ counters, key, rule, counter: find(counters, key, now) }));
      const own = used.at(0)?.counter;

      const before = running.get(turn);
      if (before && now - before.since < LOST) return { waitFor: SECOND };
      // Else strangers who know a name and never stop could keep everyone with that name out.
      const latest = own && own.wrong < FEW ? own.last : Infinity;
      const waitFor = Math.max(0, ...used.map(({ rule, counter }) => waitOf(rule === ACCOUNT ? { ...counter, last: Math.min(counter.last, latest) } : counter, rule, now)));
      if (waitFor > 0) return { waitFor: Math.ceil(waitFor) };

      const mine = { since: now };
      const lasts = used.map(({ counters, key, counter }) => {
        const { last } = counter;
        counter.wrong++;
        counter.last = now;
        counters.delete(key);
        counters.set(key, counter);
        if (counters.size > MOST) counters.delete(counters.keys().next().value!);
        return last;
      });
      running.set(turn, mine);

      let open = true;
      return {
        waitFor: 0,
        done(outcome) {
          if (!open) return { over: false };
          open = false;
          if (running.get(turn) === mine) running.delete(turn);
          if (outcome === "wrong") {
            // The wait starts with the answer, not while scrypt still runs.
            for (const { counter } of used) counter.last = steady();
            return { over: "session" in who && own!.wrong >= LAST };
          }
          used.forEach(({ counters, key, rule, counter }, i) => {
            counter.wrong = Math.max(0, counter.wrong - 1);
            if (counter.last === now) counter.last = lasts[i];
            // An address keeps its own, or a right sign in would buy more tries for another name.
            if (outcome === "finished" && (rule === ACCOUNT || !("address" in who))) counter.wrong = 0;
            if (counter.wrong === 0 && counters.get(key) === counter) counters.delete(key);
          });
          return { over: false };
        },
      };
    },
  };
}

/** An address in the one form that is compared and stored: IPv4 inside IPv6 as IPv4, IPv6 in its short form, without a zone. Empty when it is none. */
export function addressForm(address: string): string {
  const plain = address.trim().replace(/%.*$/s, "");
  if (isIP(plain) !== 6) return isIP(plain) ? plain : "";
  const short = new URL(`http://[${plain}]`).hostname.slice(1, -1);
  const inside = /^::ffff:([\da-f]{1,4}):([\da-f]{1,4})$/.exec(short);
  if (!inside) return short;
  return inside.slice(1).flatMap((part) => [parseInt(part, 16) >> 8, parseInt(part, 16) & 255]).join(".");
}

/** What counts as one place. A home gets a whole /64 of IPv6, some get a /48. */
export function placesOf(address: string): { one: string; net: string | null } {
  const form = addressForm(address);
  if (!form.includes(":")) return { one: copyOf(form), net: null };
  const [start, end] = form.split("::").map((side) => (side ? side.split(":") : []));
  const parts = end ? [...start, ...Array<string>(8 - start.length - end.length).fill("0"), ...end] : start;
  return { one: parts.slice(0, 4).join(":"), net: parts.slice(0, 3).join(":") };
}
