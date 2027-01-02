import type { Server } from "./types";

/** As in the backend: how long after a crash each new try comes, and after how long online the count ends. */
export const WAITS = [10_000, 30_000, 60_000];
export const CALM = 10 * 60_000;

/** What comes after a crash: three new tries, then the server stays down. */
export function createCrashes(tryAgain: (id: string) => Promise<void>) {
  const tries = new Map<string, number>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const stopWaiting = (id: string) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
  };
  const forget = (id: string) => {
    stopWaiting(id);
    tries.delete(id);
  };
  const later = (id: string, ms: number, work: () => void) => {
    stopWaiting(id);
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      work();
    }, ms));
  };

  return {
    /** When it starts again by itself, and what the log says of it. */
    follow(old: Server, { id, state, restartAfterCrash, nextTryAt, restoring }: Server): { nextTryAt: number | null; deed?: "crashed" | "staysDown" } {
      const none = { nextTryAt: null };
      if (state === "crashed" && old.state !== "crashed") {
        const count = tries.get(id) ?? 0;
        const wait = restartAfterCrash ? WAITS[count] : undefined;
        if (wait === undefined) {
          forget(id);
          return { ...none, deed: count ? "staysDown" : "crashed" };
        }
        later(id, wait, () => {
          tries.set(id, count + 1);
          void tryAgain(id);
        });
        return { nextTryAt: Date.now() + wait, ...(!count && { deed: "crashed" as const }) };
      }
      if (restartAfterCrash !== old.restartAfterCrash || state === "offline" || restoring) forget(id);
      else if (state === "crashed") {
        if (nextTryAt !== null) return { nextTryAt };
        forget(id);
      }
      // Someone did not wait for it.
      else if (state === "starting" && timers.has(id)) forget(id);
      else if (state === "online" && old.state !== "online" && tries.has(id)) later(id, CALM, () => forget(id));
      return none;
    },
    /** The next crash is the one after the last try. */
    useUp: (id: string) => void tries.set(id, WAITS.length),
    forget,
  };
}
