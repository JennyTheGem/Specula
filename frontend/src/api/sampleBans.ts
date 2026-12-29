/** A look at least this often, so a clock that jumps and a time longer than setTimeout can wait are both fine. */
const LOOK = 60_000;

type Hands<T> = {
  of: (serverId: string) => T[];
  /** Takes these off the list. It has to call watch again. */
  end: (serverId: string, over: T[]) => void;
};

/** Ends bans and invite links when their time is up, whether the server runs or not. */
export function createEndTimers<T extends { until: number | null }>({ of, end }: Hands<T>) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const forget = (id: string) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
  };
  /** After every change of a server's list. */
  const watch = (id: string) => {
    forget(id);
    const next = Math.min(...of(id).map((one) => one.until ?? Infinity));
    if (next === Infinity) return;
    const look = () => {
      const over = of(id).filter((one) => one.until !== null && one.until <= Date.now());
      if (over.length) end(id, over);
      else watch(id);
    };
    timers.set(id, setTimeout(look, Math.min(LOOK, Math.max(0, next - Date.now()))));
  };
  return { watch, forget };
}
