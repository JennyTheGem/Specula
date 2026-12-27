import { create } from "zustand";

import type { Server } from "./api";
import type { PlannedAction } from "./countdown";

/** now runs it without a countdown. */
export type Asked = { server: Server; action: PlannedAction; now: () => unknown };

/** The question of WhenDialog. asked stays while it closes. */
export const useWhen = create<{ asked: Asked | null; open: boolean; busy: boolean }>(() => ({ asked: null, open: false, busy: false }));

/** An answer that comes late does not touch a newer question. */
export const changeWhen = (asked: Asked | null, patch: { open?: boolean; busy?: boolean }) => useWhen.setState((s) => (s.asked === asked ? patch : s));

/** Asks when someone is online, or when it would end a countdown. Else it just runs. */
export function askWhen(server: Server, action: PlannedAction, now: () => unknown) {
  if (server.online.length === 0 && !server.countdown) void now();
  else useWhen.setState({ asked: { server, action, now }, open: true, busy: false });
}
