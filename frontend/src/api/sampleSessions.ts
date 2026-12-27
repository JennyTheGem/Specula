import { deviceOf } from "./device";
import type { OpenSession } from "./types";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

type Device = Pick<OpenSession, "browser" | "system" | "address">;
const NEW: Device[] = [
  { browser: "Chrome", system: "Android", address: "203.0.113.7" },
  { browser: "Samsung Internet", system: "Android", address: "2001:db8:85a3:1f07:9c2e:44ff:fe10:7334" },
  { browser: null, system: null, address: "198.51.100.200" },
];

/** Where the accounts are signed in besides this browser. */
export function createSampleSessions(now: number) {
  let count = 0;
  const session = (device: Device, signedInAt: number, usedAt: number): OpenSession => ({ id: `s${++count}`, ...device, signedInAt, usedAt, current: false });
  const others = new Map([
    [
      "a4",
      [
        session({ browser: "Safari", system: "iPhone", address: "198.51.100.24" }, now - 9 * DAY, now - 2 * HOUR),
        session({ browser: "Firefox", system: "Linux", address: "192.0.2.10" }, now - 16 * DAY, now - 3 * DAY),
        session({ browser: "Edge", system: "Windows", address: "203.0.113.81" }, now - 25 * DAY, now - 12 * DAY),
      ],
    ],
    ["a2", [session({ browser: "Chrome", system: "Android", address: "198.51.100.62" }, now - 4 * DAY, now - 20 * 60_000)]],
  ]);
  const of = (account: string) => others.get(account) ?? [];
  let added = 0;

  return {
    /** For a session that was saved without its time. */
    longAgo: now - 5 * HOUR,
    of: (account: string, signedInAt: number): OpenSession[] => [
      { id: "s0", ...deviceOf(navigator.userAgent), address: "192.0.2.10", signedInAt, usedAt: Date.now(), current: true },
      ...of(account).toSorted((a, b) => b.usedAt - a.usedAt),
    ],
    end(account: string, id: string) {
      const ended = of(account).find((s) => s.id === id);
      if (!ended) throw new Error("This session is not there");
      others.set(account, of(account).filter((s) => s !== ended));
      return ended;
    },
    /** False when there was none. */
    endOthers(account: string) {
      const some = of(account).length > 0;
      others.delete(account);
      return some;
    },
    add: (account: string) => void others.set(account, [...of(account), session(NEW[added++ % NEW.length], Date.now(), Date.now())]),
  };
}
