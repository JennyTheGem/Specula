import { useEffect, useState } from "react";

import { backendNow } from "./clock";

/** Counts down to a time the backend gave, and stays at 0. */
export function useSecondsLeft(until: number) {
  const [now, setNow] = useState(backendNow);
  useEffect(() => {
    const timer = setInterval(() => setNow(backendNow()), 250);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.ceil((until - now) / 1000));
}
