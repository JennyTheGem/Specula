import { useEffect, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";

import { announce } from "./components/beyond/state/announce";
import { clockText } from "./countdown";

/** A wait before the next try, first is one that runs already. left is the text that counts down, undefined when there is none. A screen reader hears once how long it takes, and once that it is over. */
export function useWait(field: RefObject<HTMLElement | null>, first = 0) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => performance.now());
  const [until, setUntil] = useState(now + first);
  const waiting = until > now;
  const textOf = (ms: number) => t("setup.codeLeft", { time: clockText(Math.ceil(Math.round(ms) / 1000)) });

  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      const at = performance.now();
      setNow(at);
      if (at >= until) announce(t("setup.codeAgain"), "polite", field.current);
    }, 250);
    return () => clearInterval(timer);
  }, [waiting, until, t, field]);

  const start = (ms: number) => {
    const at = performance.now();
    setNow(at);
    setUntil(at + ms);
    if (ms > 0) announce(textOf(ms), "polite", field.current);
  };
  return { waiting, left: waiting ? textOf(until - now) : undefined, start };
}
