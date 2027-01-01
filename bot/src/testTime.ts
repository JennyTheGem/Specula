import promises from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, onTestFinished, vi } from "vitest";
import { settle, tick, until } from "../../shared/testTime.ts";

setFlagsFromString("--expose-gc");
/** A garbage collection, now. */
export const gc = runInNewContext("gc") as () => void;

/** From here on the clock and all timers, also those of discord.js, stand still until the test moves them. The network goes on. */
export function stopTime() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
  const timers = vi.spyOn(globalThis, "setTimeout");
  // Node's own cannot be moved.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const late = new AbortController();
    setTimeout(() => late.abort(new DOMException("Too late", "TimeoutError")), ms);
    return late.signal;
  });
  // discord.js sleeps with this one.
  vi.spyOn(promises, "setTimeout").mockImplementation((ms, value, { signal } = {}) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(value as never), ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  }));
  onTestFinished(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  let looked = 0;
  /** What each count was at the end of its last pause. */
  const counted = new Map<() => number, number>();
  return {
    async pass(ms: number) {
      await settle();
      await vi.advanceTimersByTimeAsync(ms);
      await settle();
    },
    /** The same, but in small steps with room for the network in each: for a connection that must not come back by itself. */
    async drift(ms: number, step = 50) {
      for (let left = ms; left > 0; left -= step) {
        await vi.advanceTimersByTimeAsync(Math.min(step, left));
        await settle(5);
      }
      await settle();
    },
    /** Waits until something is as wanted. Meanwhile about so many ms pass, and then hardly any more. */
    async becomes(get: () => unknown, wanted: unknown, most = 0) {
      const is = () => isDeepStrictEqual(get(), wanted);
      for (let left = most; !is() && left > 0; left -= 50) {
        await vi.advanceTimersByTimeAsync(Math.min(50, left));
        await tick();
      }
      // On a busy computer the answer comes late, and what it begins needs a little time too.
      for (let round = 0; most && !is() && round < 1000; round++) {
        await settle();
        await vi.advanceTimersByTimeAsync(1);
      }
      await until(is).catch(() => {});
      expect(get()).toEqual(wanted);
    },
    /** Waits until a pause of exactly this length has begun, then runs during. count goes up at its end and not a moment earlier, also not since the pause before. It begins at 1. */
    async pause(ms: number, count: () => number, during = () => {}) {
      const begun = () => timers.mock.calls.findIndex(([, length], n) => n >= looked && length === ms);
      await until(() => begun() >= 0).catch(() => expect(timers.mock.calls.slice(looked).map(([, length]) => length)).toContain(ms));
      looked = begun() + 1;
      during();
      const before = counted.get(count) ?? 1;
      counted.set(count, before + 1);
      await vi.advanceTimersByTimeAsync(ms - 1);
      await settle();
      expect([ms, count()]).toEqual([ms, before]);
      await vi.advanceTimersByTimeAsync(1);
      await until(() => count() > before);
      expect([ms, count()]).toEqual([ms, before + 1]);
    },
  };
}
