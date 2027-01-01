import { isIP } from "node:net";
import type { Clock } from "../parts.ts";

/** A code of the app has a million values, so wrong ones wait long. A recovery code cannot be guessed and never waits. */
export type Code = "app" | "recovery";

/** Who tries a password. A sign in from a known browser counts for that browser only, one from an open session for that session only, but all of one account take turns. account alone: a hash for someone else. It has a turn of its own, or a copy of a session could hold up every check of the person with it. A stranger names no account, or they could hold up the person and see when they sign in. code in a session: the question asks for both, and a wrong try counts for both, or the wait would tell which one was right. */
export type Who = { address: string; name: string } | { knownBrowser: string; account: string } | { session: string; account: string; code?: Code } | { account: string } | CodeStep;
/** The code after the right password of a sign in. codeOf: the name of the account. browser: the key of a known one, or of a setup that waits for its first code. */
type CodeStep = { codeOf: string; browser: string | null; code: Code };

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

/** How many wrong ones are free. After them the wait starts at first and doubles up to longest. */
type Rule = { free: number; first: number; longest: number };
const ONE: Rule = { free: 5, first: SECOND, longest: 5 * MINUTE };
const NET: Rule = { free: 50, first: SECOND, longest: 5 * MINUTE };
const ACCOUNT: Rule = { free: 10, first: SECOND, longest: 30 * SECOND };
/** Only who knows the password can cause this wait. */
const CODE: Rule = { free: 5, first: MINUTE, longest: 60 * MINUTE };

/** last: when the last wrong one was. */
type Counter = { wrong: number; last: number };

/** For every key that is kept: V8 keeps the whole text in memory behind a piece of it. */
const copyOf = (piece: string) => Buffer.from(piece).toString();
/** The name as it is counted. */
const shortOf = (name: string) => copyOf(name.slice(0, 100).toLowerCase());

/** Counts in memory. steady is the monotonic clock. */
export function createLimits(steady: Clock): Limits {
  // The one whose last try is oldest comes first. Each kind on its own, or invented names push out the addresses, which then count as fresh.
  const kept = { session: new Map<string, Counter>(), browser: new Map<string, Counter>(), address: new Map<string, Counter>(), net: new Map<string, Counter>(), name: new Map<string, Counter>(), code: new Map<string, Counter>() };
  /** The try of each address and account, and the hash of each account, that has no answer yet. */
  const running = new Map<string, { since: number }>();

  const find = (counters: Map<string, Counter>, key: string, now: number): Counter => {
    const found = counters.get(key);
    return found && now - found.last < FORGOTTEN ? found : { wrong: 0, last: -Infinity };
  };
  const waitOf = ({ wrong, last }: Counter, { free, first, longest }: Rule, now: number) =>
    wrong < free ? 0 : last + Math.min(first * 2 ** (wrong - free), longest) - now;

  return {
    begin(who) {
      const now = steady();
      // The first one is whoever tries.
      const rules: [counters: Map<string, Counter>, key: string, rule: Rule][] = [];
      /** What a finished one clears beside its own rules. */
      const clears: [counters: Map<string, Counter>, key: string][] = [];
      let turn: string;
      if ("codeOf" in who) {
        const key = who.browser ?? shortOf(who.codeOf);
        turn = `code ${key}`;
        if (who.code === "app") rules.push([kept.code, key, CODE]);
        clears.push([kept.code, key], [who.browser === null ? kept.name : kept.browser, key]);
      } else if ("address" in who) {
        const { one, net } = placesOf(who.address);
        turn = `address ${one}`;
        rules.push([kept.address, one, ONE], [kept.name, shortOf(who.name), ACCOUNT]);
        if (net) rules.push([kept.net, net, NET]);
        // Finished without a code: two-factor was turned off, and what was typed for the old app is over.
        clears.push([kept.code, shortOf(who.name)]);
      } else {
        turn = `account ${who.account}`;
        if ("session" in who) {
          rules.push([kept.session, who.session, ONE]);
          if (who.code === "app") rules.push([kept.code, who.session, CODE]);
          if (who.code) clears.push([kept.code, who.session]);
        } else if ("knownBrowser" in who) rules.push([kept.browser, who.knownBrowser, ONE]);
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
          if (outcome === "finished") for (const [counters, key] of clears) counters.delete(key);
          return { over: false };
        },
      };
    },
  };
}

/** So many calls a minute an address has without a session. */
export const STRANGER_CALLS = 300;

/** Counts the calls nobody is signed in for, in memory. What it returns gives the ms a call from this address has to wait, 0 lets it in. */
export function createStrangers(steady: Clock) {
  // The one whose minute began first comes first.
  const kept = new Map<string, { since: number; calls: number }>();
  return (address: string): number => {
    const { one } = placesOf(address);
    const now = steady();
    let minute = kept.get(one);
    if (!minute || now - minute.since >= MINUTE) {
      minute = { since: now, calls: 0 };
      kept.delete(one);
      kept.set(one, minute);
      if (kept.size > MOST) kept.delete(kept.keys().next().value!);
    }
    if (minute.calls >= STRANGER_CALLS) return Math.ceil(minute.since + MINUTE - now);
    minute.calls++;
    return 0;
  };
}

/** So many names an hour someone from Discord can send for one server, over all their links. */
export const NAMES = 5;
/** So many an hour can come by one link of the team: a whole group can have the same one on the same evening. */
export const LINK_NAMES = 300;
/** So many an hour one address can send by links of the team: a family or a few friends in one place. */
export const ADDRESS_NAMES = 30;

/** Counts the names of each key, in memory, at most `most` an hour. */
export function createNames(steady: Clock, most = NAMES) {
  // When each name was, oldest first, free are those that were given back. Whoever sent one last comes last.
  const kept = new Map<string, { names: number[]; free: number[] }>();
  const recent = (key: string, now: number) => {
    const { names, free } = kept.get(key) ?? { names: [], free: [] };
    const isRecent = (time: number) => now - time < 60 * MINUTE;
    return { names: names.filter(isRecent), free: free.filter(isRecent) };
  };
  return {
    /** The ms until the next name counts, 0 when one is left. */
    waitOf(key: string): number {
      const now = steady();
      const { names } = recent(key, now);
      return names.length < most ? 0 : Math.ceil(names[0] + 60 * MINUTE - now);
    },
    /** Counts one and returns what takes that back, null when none is left. Only as many an hour are taken back as count, or someone could try names without an end while Mojang is down. */
    use(key: string): (() => void) | null {
      const now = steady();
      const { names, free } = recent(key, now);
      if (names.length >= most) return null;
      kept.delete(key);
      kept.set(key, { names: [...names, now], free });
      if (kept.size > MOST) kept.delete(kept.keys().next().value!);
      return () => {
        const { names, free } = recent(key, steady());
        const mine = names.indexOf(now);
        if (mine >= 0 && free.length < most) kept.set(key, { names: names.toSpliced(mine, 1), free: [...free, now] });
      };
    },
  };
}
export type Names = ReturnType<typeof createNames>;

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
