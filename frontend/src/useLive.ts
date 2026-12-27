import { useEffect, useState } from "react";

const EVERY = 15_000;
const TOO_LONG = 10_000;

type Live<T> = { data?: T; failed: boolean; /** When data arrived. */ at: number };

const inTime = <T>(answer: Promise<T>) => {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("No answer")), TOO_LONG)));
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
};

/** Asks again every 15 seconds while the tab is visible, and at once when `changed` is another. ask keeps its identity, the last answer stays when one fails. */
export function useLive<T>(ask: () => Promise<T>, changed?: string): Live<T> {
  const [live, setLive] = useState<Live<T>>({ failed: false, at: 0 });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let asking = false;
    let over = false;
    const run = async () => {
      clearTimeout(timer);
      if (asking) return;
      asking = true;
      try {
        const data = await inTime(ask());
        if (!over) setLive({ data, failed: false, at: Date.now() });
      } catch {
        if (!over) setLive((last) => ({ ...last, failed: true }));
      }
      asking = false;
      if (!over) timer = setTimeout(again, EVERY);
    };
    const again = () => {
      if (!document.hidden) void run();
    };
    void run();
    document.addEventListener("visibilitychange", again);
    return () => {
      over = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [ask, changed]);

  return live;
}
