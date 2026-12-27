import { useCallback, useMemo } from "react";

import { api } from "../api";
import { weekOf } from "../playHours";
import { useLive } from "../useLive";

// It gets one new hour each hour.
const EVERY = 10 * 60_000;

/** When people play on a server. week is null until it is there. */
export function usePlayWeek(id: string) {
  const { data, failed, again, trying } = useLive(useCallback(() => api.playHours(id), [id]), undefined, EVERY);
  const week = useMemo(() => (data ? weekOf(data) : null), [data]);
  return { week, timeZone: data?.timeZone, failed, again, trying };
}
