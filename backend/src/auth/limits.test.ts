import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import { addressForm, createLimits, createNames, createStrangers, LOST, MOST, NAMES, STRANGER_CALLS, type Outcome, type Who } from "./limits.ts";

const SECOND = 1000;
const HOUR = 3_600_000;

/** Limits on a clock that stands still until the test moves it. */
function limits() {
  let now = 5000;
  const { begin } = createLimits(() => now);
  /** Its wait when it is not let in, else how it ended. */
  const attempt = (who: Who, outcome: Outcome = "wrong") => {
    const tried = begin(who);
    if (!tried.done) return tried.waitFor;
    return tried.done(outcome).over ? "over" : outcome;
  };
  /** The waits after each of so many wrong ones, each taken as soon as it may be. */
  const waits = (who: (i: number) => Who, count: number) =>
    Array.from({ length: count }, (_, i) => {
      expect(attempt(who(i))).toBe("wrong");
      const next = begin(who(i + 1));
      if (next.done) next.done("none");
      else now += next.waitFor - 1;
      if (!next.done) expect(attempt(who(i + 1)), "a ms too early").toBe(1);
      now += next.done ? 0 : 1;
      return next.waitFor;
    });
  return { begin, attempt, waits, pass: (ms: number) => void (now += ms) };
}
const from = (address: string, name = "owner"): Who => ({ address, name });
const known = (knownBrowser: string, account = "owner"): Who => ({ knownBrowser, account });
const inside = (session: string, account = "owner"): Who => ({ session, account });
const code = (codeOf: string, browser: string | null = null, kind: "app" | "recovery" = "app"): Who => ({ codeOf, browser, code: kind });
const v4 = (i: number) => `198.51.${100 + (i >> 8)}.${i & 255}`;
const doubling = (count: number, longest: number) => Array.from({ length: count }, (_, i) => Math.min(SECOND * 2 ** i, longest));

test("an address has 5 free, then the wait doubles up to 5 minutes", () => {
  // A new name each time, so only the address counts.
  expect(limits().waits((i) => from("192.0.2.1", `name${i}`), 16)).toEqual([0, 0, 0, 0, ...doubling(12, 300 * SECOND)]);
});

test("an account has 10 free, then the wait doubles up to 30 s, the same for one that does not exist", () => {
  const walk = (name: (i: number) => string) => {
    const { attempt, waits } = limits();
    // Each address has three wrong ones, so none goes by its own last one.
    for (let i = 0; i < 60; i++) attempt(from(v4(i % 20), `else${i}`));
    return waits((i) => from(v4(i), name(i)), 17);
  };
  const real = walk(() => "owner");
  expect(real).toEqual([...Array(9).fill(0), 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000]);
  expect(walk(() => "nobody-here")).toEqual(real);
  expect(walk((i) => (i % 2 ? "Owner" : "OWNER"))).toEqual(real);
});

test("while an account waits, an address with fewer than 3 wrong ones in 24 hours goes by its own last one, and a known browser never waits for it", () => {
  const { attempt, pass } = limits();
  for (let i = 0; i < 40; i++) attempt(from(v4(i)));
  expect(attempt(from(v4(0)))).toBe(30_000);
  expect(attempt(from("203.0.113.1"))).toBe("wrong");
  expect(attempt(from("203.0.113.1"))).toBe(30_000);
  expect(attempt(known("phone"), "finished")).toBe("finished");
  // What was right leaves the address as fresh as it was.
  expect(attempt(from("203.0.113.2"), "right")).toBe("right");
  expect(attempt(from("203.0.113.2"), "none")).toBe("none");
  expect(attempt(from("203.0.113.2"))).toBe("wrong");
  expect(attempt(from("203.0.113.2"))).toBe(30_000);
  pass(24 * HOUR - 1);
  // Its third one, and from then on it waits for everyone's.
  for (let i = 0; i < 2; i++) {
    expect(attempt(from("203.0.113.2"))).toBe("wrong");
    pass(30 * SECOND);
  }
  for (let i = 100; i < 111; i++) attempt(from(v4(i)));
  expect(attempt(from("203.0.113.2"))).toBe(30_000);
  pass(24 * HOUR);
  for (let i = 200; i < 211; i++) attempt(from(v4(i)));
  expect(attempt(from("203.0.113.2"))).toBe("wrong");
});

test("strangers who go on without end do not keep out someone who mistypes twice", () => {
  const { attempt, pass } = limits();
  let stranger = 0;
  const next = () => attempt(from(v4(stranger++)));
  for (let i = 0; i < 40; i++) next();
  const me = from("203.0.113.1");
  for (const typed of ["wrong", "wrong", "finished"] as const) {
    expect(attempt(me, typed)).toBe(typed);
    if (typed === "finished") break;
    expect(attempt(me)).toBe(30_000);
    pass(20 * SECOND);
    expect(next()).toBe("wrong");
    pass(10 * SECOND);
  }
});

test("a wrong one for another name makes nobody wait longer than the account does", () => {
  const { attempt, pass } = limits();
  for (let i = 0; i < 40; i++) attempt(from(v4(i)));
  pass(HOUR);
  expect(attempt(from("203.0.113.1", "me"))).toBe("wrong");
  expect(attempt(from("203.0.113.1"))).toBe("wrong");
});

test("IPv6 counts per /64, and per /48 with 50 free", () => {
  const { attempt, waits } = limits();
  // One /64, another address each time.
  expect(waits((i) => from(`2001:db8:1:1::${i + 1}`, `name${i}`), 7).slice(3)).toEqual([0, 1000, 2000, 4000]);
  const many = limits();
  expect(many.waits((i) => from(`2001:db8:2:${i.toString(16)}::1`, `name${i}`), 60)).toEqual([...Array(49).fill(0), ...doubling(11, 300 * SECOND)]);
  // Neither another /48, nor IPv4, nor a known browser waits for it.
  many.attempt(from("2001:db8:2:ffff::1"));
  expect(many.attempt(from("2001:db8:2:fffe::1"))).toBeGreaterThan(1000);
  for (const who of [from("2001:db8:3::1"), from("192.0.2.1"), known("phone")]) expect(many.attempt(who, "finished")).toBe("finished");
  expect(attempt(from("::ffff:192.0.2.9"))).toBe("wrong");
});

test("one address in several forms is one", () => {
  const { attempt } = limits();
  for (const form of ["192.0.2.1", "::ffff:192.0.2.1", "::ffff:c000:201", "::FFFF:192.0.2.1%eth0", "0:0:0:0:0:ffff:192.0.2.1"]) expect(attempt(from(form, form))).toBe("wrong");
  expect(attempt(from("192.0.2.1", "another"))).toBe(1000);
  expect(attempt(from("::ffff:192.0.2.2", "another"))).toBe("wrong");
});

test("50 at once: one is let in for each address and account, and it is counted before it ends", () => {
  for (const who of [from("192.0.2.1"), known("phone"), inside("s1"), { account: "owner" }]) {
    const { begin } = limits();
    const tries = Array.from({ length: 50 }, () => begin(who));
    expect(tries.filter((one) => one.done)).toHaveLength(1);
    expect(tries.slice(1).every((one) => one.waitFor === 1000)).toBe(true);
  }
  // From many addresses the account counts them all, before a single one ended. Each still has its first one.
  const { begin, attempt } = limits();
  for (let i = 0; i < 30; i++) attempt(from(v4(i), "someone-else"));
  expect(Array.from({ length: 30 }, (_, i) => begin(from(v4(i)))).filter((one) => one.done)).toHaveLength(10);
});

test("one account has one at a time over all its sessions and known browsers, everyone else goes on", () => {
  const all = [inside("s1"), inside("s2"), known("phone"), known("tablet")];
  for (const who of all) {
    const { begin, attempt } = limits();
    const { done } = begin(who);
    // The same second for everyone, and it counts as nothing.
    for (let i = 0; i < 10; i++) expect(all.map((next) => attempt(next))).toEqual(Array(4).fill(1000));
    // Neither another account, nor a hash for someone else, nor a stranger who types this name.
    for (const next of [{ account: "owner" }, inside("s3", "helper"), known("phone", "helper"), { account: "helper" }, from("192.0.2.1")]) expect(attempt(next)).toBe("wrong");
    done!("finished");
    for (const next of all) expect(attempt(next)).toBe("wrong");
  }
  // A stranger who is at it does not hold up the person, and neither does a hash: only wrong tries get slower, so with a copy of a session it could go on for ever.
  for (const who of [from("192.0.2.1"), { account: "owner" }]) {
    const { begin, attempt } = limits();
    begin(who);
    expect([attempt(who), ...all.map((next) => attempt(next, "finished"))]).toEqual([1000, ...Array(4).fill("finished")]);
  }
});

test("wrong ones of one session or browser make no other one of the account wait longer", () => {
  const { attempt } = limits();
  for (const who of [inside("s1"), known("phone")]) {
    for (let i = 0; i < 5; i++) expect(attempt(who)).toBe("wrong");
    expect(attempt(who)).toBe(1000);
  }
  for (const who of [inside("s2"), known("tablet"), { account: "owner" }]) expect(attempt(who, "finished")).toBe("finished");
  expect([attempt(inside("s1")), attempt(known("phone"))]).toEqual([1000, 1000]);
});

test("a right password takes its own try back, and nothing else", () => {
  const { attempt, pass } = limits();
  for (let i = 0; i < 5; i++) attempt(from("192.0.2.1", `name${i}`));
  pass(1000);
  // The own account in between buys the address nothing, and costs it nothing.
  for (let i = 0; i < 3; i++) expect(attempt(from("192.0.2.1", "mine"), "finished")).toBe("finished");
  expect(attempt(from("192.0.2.1"))).toBe("wrong");
  expect(attempt(from("192.0.2.1", "mine"), "finished")).toBe(2000);
});

test("only a finished sign in clears the account, one from a known browser clears that browser", () => {
  const { attempt } = limits();
  const spend = () => {
    for (let i = 0; i < 10; i++) attempt(from(v4(i)));
  };
  spend();
  const waiting = from(v4(0));
  attempt(from("203.0.113.1"), "right");
  expect(attempt(waiting)).toBe(1000);
  attempt(known("phone"), "finished");
  expect(attempt(waiting)).toBe(1000);
  attempt(from("203.0.113.1"), "finished");
  expect(attempt(waiting)).toBe("wrong");

  for (let i = 0; i < 4; i++) attempt(known("phone"));
  attempt(known("phone"), "finished");
  for (let i = 0; i < 5; i++) expect(attempt(known("phone"))).toBe("wrong");
  expect(attempt(known("phone"))).toBe(1000);
  expect(attempt(known("tablet"))).toBe("wrong");
});

test("a session waits alone and is over after 20 wrong ones in a row", () => {
  const { attempt, waits, pass } = limits();
  const session = inside("s1");
  expect(waits(() => session, 19).slice(3, 7)).toEqual([0, 1000, 2000, 4000]);
  expect(attempt(inside("s2"))).toBe("wrong");
  expect(attempt(from("192.0.2.1"))).toBe("wrong");
  expect(attempt(session)).toBe("over");
  // In a row: one that was right starts again.
  for (let i = 0; i < 19; i++, pass(300 * SECOND)) expect(attempt(inside("s3"))).toBe("wrong");
  expect(attempt(inside("s3"), "finished")).toBe("finished");
  for (let i = 0; i < 19; i++, pass(300 * SECOND)) expect(attempt(inside("s3"))).toBe("wrong");
  expect(attempt(inside("s3"))).toBe("over");
});

test("codes have 5 free, then a minute that doubles up to an hour, a known browser for itself", () => {
  const { attempt, waits, pass } = limits();
  expect(waits(() => code("owner"), 14)).toEqual([0, 0, 0, 0, ...[1, 2, 4, 8, 16, 32, 60, 60, 60, 60].map((minutes) => minutes * 60 * SECOND)]);
  expect([attempt(code("owner")), attempt(code("owner"))]).toEqual(["wrong", HOUR]);
  expect([attempt(code("owner", "browser")), attempt(code("mira")), attempt(known("browser")), attempt(from("192.0.2.1"))]).toEqual(Array(4).fill("wrong"));
  // The right password in between clears nothing.
  expect([attempt(from("192.0.2.2"), "right"), attempt(code("owner"))]).toEqual(["right", HOUR]);
  pass(24 * HOUR);
  expect(attempt(code("owner"))).toBe("wrong");
});

test("a recovery code works while codes wait, and that finished sign in clears the wrong codes and passwords", () => {
  const { attempt } = limits();
  for (let i = 0; i < 5; i++) attempt(code("owner"));
  for (let i = 0; i < 10; i++) attempt(from(v4(i)));
  expect([attempt(code("owner")), attempt(from(v4(0)))]).toEqual([60 * SECOND, SECOND]);
  expect(attempt(code("owner", null, "recovery"))).toBe("wrong");
  expect([attempt(code("owner")), attempt(from(v4(0)))]).toEqual([60 * SECOND, SECOND]);
  expect(attempt(code("owner", null, "recovery"), "finished")).toBe("finished");
  expect([attempt(code("owner")), attempt(from(v4(0)))]).toEqual(["wrong", "wrong"]);
});

test("a sign in that needs no code any more clears the wrong codes of the old app, the right password alone does not", () => {
  const { attempt } = limits();
  for (let i = 0; i < 5; i++) attempt(code("owner"));
  expect([attempt(from("192.0.2.1", "mira"), "finished"), attempt(from("192.0.2.1"), "right"), attempt(code("owner"))]).toEqual(["finished", "right", 60 * SECOND]);
  expect([attempt(from("192.0.2.1"), "finished"), attempt(code("owner"))]).toEqual(["finished", "wrong"]);
});

test("a finished code in a known browser clears that browser and leaves the wait of strangers", () => {
  const { attempt } = limits();
  for (const who of [code("owner"), code("owner", "browser"), known("browser")]) for (let i = 0; i < 4; i++) attempt(who);
  expect(attempt(code("owner", "browser"), "finished")).toBe("finished");
  for (const who of [code("owner", "browser"), known("browser")]) expect([1, 2, 3, 4, 5].map(() => attempt(who))).toEqual(Array(5).fill("wrong"));
  expect([attempt(code("owner")), attempt(code("owner"))]).toEqual(["wrong", 60 * SECOND]);
});

test("a question for both in a session counts for both, a recovery code waits only as a password does", () => {
  const { attempt, pass } = limits();
  const both = (kind: "app" | "recovery"): Who => ({ session: "s", account: "owner", code: kind });
  for (let i = 0; i < 5; i++) expect(attempt(both("app"))).toBe("wrong");
  expect([attempt(both("app")), attempt(both("recovery"))]).toEqual([60 * SECOND, SECOND]);
  pass(SECOND);
  expect(attempt(both("recovery"), "finished")).toBe("finished");
  expect(attempt(both("app"))).toBe("wrong");
  // Never more than 20, whatever was typed.
  for (let i = 0; i < 18; i++) {
    pass(HOUR);
    expect(attempt(both(i % 2 ? "app" : "recovery"))).toBe("wrong");
  }
  pass(HOUR);
  expect(attempt(both("app"))).toBe("over");
});

test("a try that never ends counts as wrong, and holds its address up for a minute only", () => {
  const { begin, attempt, pass } = limits();
  const lost = begin(from("192.0.2.1"));
  pass(LOST - 1);
  expect(attempt(from("192.0.2.1"))).toBe(1000);
  pass(1);
  const second = begin(from("192.0.2.1"));
  // The late end of the first does not let a third one in beside the second.
  lost.done!("wrong");
  expect(attempt(from("192.0.2.1"))).toBe(1000);
  second.done!("wrong");
  for (let i = 0; i < 3; i++) expect(attempt(from("192.0.2.1"))).toBe("wrong");
  expect(attempt(from("192.0.2.1"))).toBe(1000);
});

test("done counts once", () => {
  const { begin, attempt } = limits();
  for (let i = 0; i < 4; i++) attempt(from("192.0.2.1", `name${i}`));
  const { done } = begin(from("192.0.2.1"));
  done!("wrong");
  done!("finished");
  done!("right");
  expect(attempt(from("192.0.2.1"))).toBe(1000);
});

test("the wait starts with the answer, however long scrypt took", () => {
  const { begin, attempt, pass } = limits();
  for (let i = 0; i < 4; i++) attempt(from("192.0.2.1", `name${i}`));
  const { done } = begin(from("192.0.2.1"));
  pass(20 * SECOND);
  done!("wrong");
  expect(attempt(from("192.0.2.1"))).toBe(1000);
});

test("a counter is forgotten 24 hours after its last wrong try", () => {
  const { attempt, pass } = limits();
  for (let i = 0; i < 9; i++, pass(300 * SECOND)) attempt(from("192.0.2.1", `name${i}`));
  pass(24 * HOUR - 300 * SECOND - 1);
  expect(attempt(from("192.0.2.1", "a"), "right")).toBe("right");
  pass(1);
  for (let i = 0; i < 5; i++) expect(attempt(from("192.0.2.1", `again${i}`))).toBe("wrong");
  expect(attempt(from("192.0.2.1", "b"))).toBe(1000);
});

test("at most 10,000 of a kind are kept, and the one tried longest ago goes first", () => {
  const { attempt, pass } = limits();
  const spent = (session: string) => {
    for (let i = 0; i < 5; i++) attempt(inside(session));
  };
  spent("old");
  spent("used");
  for (let i = 0; i < MOST - 2; i++) attempt(inside(`s${i}`));
  expect([attempt(inside("old")), attempt(inside("used"))]).toEqual([1000, 1000]);
  pass(1000);
  attempt(inside("used"));
  for (const session of ["one more", "and another"]) attempt(inside(session));
  expect(attempt(inside("used"))).toBe(2000);
  // Gone, so it has all its free ones again.
  for (let i = 0; i < 5; i++) expect(attempt(inside("old"))).toBe("wrong");
});

test("invented names push out no address, or it would count as fresh again", () => {
  const { attempt } = limits();
  for (let i = 0; i < 5; i++) attempt(from("192.0.2.1", `name${i}`));
  for (let i = 0; i < MOST; i++) expect(attempt(from(v4(i % 2500), `invented${i}`))).toBe("wrong");
  expect(attempt(from("192.0.2.1"))).toBe(1000);
});

test("neither a long name nor what was sent before a forwarded address stays in memory", () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  const used = () => (collect(), process.memoryUsage().heapUsed);
  const { attempt } = limits();
  const before = used();
  const long = (i: number) => `${i}-`.padEnd(60_000, "ab");
  for (let i = 0; i < 500; i++) attempt(from(`${long(i)},${v4(i)}`.split(",")[1], long(i)));
  // Each of the two would be 30 MB.
  expect(used() - before).toBeLessThan(5_000_000);
  // Used until here, else nothing of it is left to measure.
  expect(attempt(from(v4(499), "499-".padEnd(60_000, "ab")))).toBe("wrong");
});

test.each([
  ["192.0.2.4", "192.0.2.4"],
  ["::ffff:192.0.2.4", "192.0.2.4"],
  ["::ffff:c000:204", "192.0.2.4"],
  ["::ffff:198.51.100.8", "198.51.100.8"],
  [" 192.0.2.4 ", "192.0.2.4"],
  ["2001:db8::1%eth0", "2001:db8::1"],
  ["2001:DB8:0:0:0:0:0:1", "2001:db8::1"],
  ["::", "::"],
  ["", ""],
  ["evil", ""],
  ["203.0.113.9:80", ""],
  ["[::1]", ""],
  ["192.0.2.4/24", ""],
  ["192.0.2.04", ""],
])("the form of %s is %s", (address, form) => expect(addressForm(address)).toBe(form));

/** The calls of strangers on a clock that the test moves. use calls so often and returns the last wait. */
function strangers() {
  let now = 5000;
  const waitOf = createStrangers(() => now);
  const use = (address: string, calls = STRANGER_CALLS) => Array.from({ length: calls }, () => waitOf(address)).at(-1);
  return { waitOf, use, pass: (ms: number) => void (now += ms) };
}

test("a stranger has 300 calls a minute, then waits until the minute is over, and calling on does not make it longer", () => {
  const { waitOf, use, pass } = strangers();
  expect([use("192.0.2.1", 300), waitOf("192.0.2.1")]).toEqual([0, 60 * SECOND]);
  pass(20 * SECOND + 0.5);
  expect([use("192.0.2.1", 1000), waitOf("192.0.2.2")]).toEqual([40 * SECOND, 0]);
  pass(40 * SECOND - 1);
  expect(waitOf("192.0.2.1")).toBe(1);
  pass(1);
  expect([use("192.0.2.1", 300), waitOf("192.0.2.1")]).toEqual([0, 60 * SECOND]);
});

test("a whole /64 of IPv6 is one stranger, and so is one address in several forms", () => {
  const { waitOf, use } = strangers();
  for (const [same, other] of [["2001:db8:1:1::1", "2001:db8:1:2::1"], ["192.0.2.1", "192.0.2.2"]]) expect([use(same), waitOf(other)]).toEqual([0, 0]);
  for (const same of ["2001:db8:1:1:ffff::9", "::ffff:192.0.2.1"]) expect(waitOf(same)).toBe(60 * SECOND);
});

test("of the strangers the 10,000 newest are remembered", () => {
  const { waitOf, use, pass } = strangers();
  use("192.0.2.1");
  pass(30 * SECOND);
  use("192.0.2.2");
  pass(30 * SECOND);
  // Its next minute, so the other one is the oldest.
  use("192.0.2.1");
  for (let i = 0; i < MOST - 2; i++) waitOf(v4(i));
  expect([waitOf("192.0.2.1"), waitOf("192.0.2.2")]).toEqual([60 * SECOND, 30 * SECOND]);
  waitOf("203.0.113.1");
  expect([waitOf("192.0.2.1"), waitOf("192.0.2.2")]).toEqual([60 * SECOND, 0]);
});

test("five names an hour for each person, each counts for an hour, and one that is given back never counted", () => {
  let now = 7;
  const names = createNames(() => now);
  const back = names.use("one");
  now += 10 * 60 * SECOND;
  for (let i = 0; i < 3; i++) expect(names.use("one")).not.toBeNull();
  back!();
  for (let i = 0; i < 2; i++) expect([names.waitOf("one"), names.use("one")]).toEqual([0, expect.any(Function)]);
  expect([names.waitOf("one"), names.use("one"), names.waitOf("two")]).toEqual([3600 * SECOND, null, 0]);
  now += 3600 * SECOND - 0.5;
  expect([names.waitOf("one"), names.use("one")]).toEqual([1, null]);
  now += 0.5;
  expect(names.waitOf("one")).toBe(0);
});

test("of the people who sent names the 10,000 newest are remembered", () => {
  const names = createNames(() => 0);
  const fill = (key: string, count = NAMES) => Array.from({ length: count }, () => names.use(key));
  fill("first", 1);
  fill("second");
  fill("first", NAMES - 1);
  for (let i = 0; i < MOST - 2; i++) names.use(`${i}`);
  expect([names.waitOf("first"), names.waitOf("second")].map(Boolean)).toEqual([true, true]);
  names.use("one more");
  expect([names.waitOf("first"), names.waitOf("second")].map(Boolean)).toEqual([true, false]);
});

test("only five names an hour can be given back, the next ones count", () => {
  let now = 7;
  const names = createNames(() => now);
  const back = (count: number) => Array.from({ length: count }, () => names.use("one")!());
  back(5);
  now += 30 * 60 * SECOND;
  back(4);
  expect([names.waitOf("one"), names.waitOf("two")]).toEqual([0, 0]);
  back(1);
  expect([names.waitOf("one"), names.use("one")]).toEqual([3600 * SECOND, null]);
  // The first five are over, and each that counted half an hour later.
  now += 30 * 60 * SECOND;
  expect(names.waitOf("one")).toBe(30 * 60 * SECOND);
  now += 30 * 60 * SECOND;
  back(5);
  expect(names.waitOf("one")).toBe(0);
});
