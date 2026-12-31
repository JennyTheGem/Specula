import { useCallback, useEffect, useRef, useState } from "react";

import { NotBuiltError } from "./api";

const EVERY = 15_000;
const TOO_LONG = 10_000;

type Live<T> = { data?: T; failed: boolean; /** It fails every time. */ hopeless?: boolean; /** When data arrived. */ at: number };
export type Again = {
  /** For the button that tries again. Missing when this version of Specula cannot do it yet. */
  again?: () => void;
  /** It was pressed and no answer is there yet. */
  trying: boolean;
};

const inTime = <T>(answer: Promise<T>) => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("No answer")), TOO_LONG)));
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
};

/** Asks again every 15 seconds while the tab is visible, and at once when `changed` is another. ask keeps its identity, the last answer stays when one fails. A tab that comes back or a press while a question runs asks once more after it. `every` is for what changes slowly, a failure still asks again after 15 seconds. With null it asks once, and again only when told: put is then for an answer that came another way, such as with a save. */
export function useLive<T>(ask: () => Promise<T>, changed?: string, every: number | null = EVERY): Live<T> & Again & { put: (data: T) => void } {
  const [live, setLive] = useState<Live<T>>({ failed: false, at: 0 });
  const [trying, setTrying] = useState(false);
  const now = useRef<() => void>(undefined);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let asking = false;
    let over = false;
    // Came while a question ran, whose answer can be older: it asks once more after it.
    let missed: "press" | "tab" | undefined;
    const run = async (by?: "press" | "tab") => {
      if (over) return;
      if (asking) {
        if (missed !== "press") missed = by;
        return;
      }
      clearTimeout(timer);
      asking = true;
      let next: number | null = every;
      try {
        const data = await inTime(ask());
        if (!over) setLive({ data, failed: false, at: Date.now() });
      } catch (error) {
        const hopeless = error instanceof NotBuiltError;
        if (next !== null) next = hopeless ? null : EVERY;
        if (!over) setLive((last) => ({ ...last, failed: true, hopeless }));
      }
      asking = false;
      if (over) return;
      const signal = missed;
      missed = undefined;
      if (signal !== "press") setTrying(false);
      if (signal === "press" || (signal && !document.hidden)) return void run();
      if (next !== null) timer = setTimeout(again, next);
    };
    const again = () => {
      if (!document.hidden) void run("tab");
    };
    void run();
    now.current = () => void run("press");
    if (every === null) return () => void (over = true);
    document.addEventListener("visibilitychange", again);
    return () => {
      over = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [ask, changed, every]);

  const again = useCallback(() => {
    setTrying(true);
    now.current?.();
  }, []);
  const put = useCallback((data: T) => setLive({ data, failed: false, at: Date.now() }), []);
  const { data, failed, hopeless, at } = live;
  return { data, failed, at, again: hopeless ? undefined : again, trying, put };
}
