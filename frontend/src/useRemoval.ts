import { isHeld, isStopped, powerKey, removeKey } from "./actions";
import type { Server } from "./api";
import { useRunning } from "./store";

/** Whether it can be removed now, for the menu and for a button beside it. */
export function useRemoval(server: Server) {
  const now = useRunning();
  const powering = now(powerKey(server));
  const stopped = isStopped(server);
  return { stopped, powering: powering !== undefined, removing: now(removeKey(server)) !== undefined, removable: stopped && !isHeld(server) && !powering?.late };
}
