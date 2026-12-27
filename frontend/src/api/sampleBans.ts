import type { Ban } from "./types";

/** A look at least this often, so a clock that jumps and a ban longer than setTimeout can wait are both fine. */
const LOOK = 60_000;

type Hands = {
  of: (serverId: string) => Ban[];
  /** Takes these off the list. It has to call watch again. */
  end: (serverId: string, over: Ban[]) => void;
};

/** Lifts bans when their time is up, whether the server runs or not. */
export function createBanTimers({ of, end }: Hands) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const forget = (id: string) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
  };
  /** After every change of a server's list. */
  const watch = (id: string) => {
    forget(id);
    const next = Math.min(...of(id).map((ban) => ban.until ?? Infinity));
    if (next === Infinity) return;
    const look = () => {
      const over = of(id).filter((ban) => ban.until !== null && ban.until <= Date.now());
      if (over.length) end(id, over);
      else watch(id);
    };
    timers.set(id, setTimeout(look, Math.min(LOOK, Math.max(0, next - Date.now()))));
  };
  return { watch, forget };
}
