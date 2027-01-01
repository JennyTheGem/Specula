import { earlyStopKey, isHeld, powerKey } from "./actions";
import type { Server } from "./api";
import { useRunning } from "./store";

/** For every button that stops a server. One that starts can be stopped too: it may never come up. */
export function useStop(server: Server) {
  const now = useRunning();
  const { state } = server;
  const power = now(powerKey(server));
  const early = now(earlyStopKey(server)) !== undefined;
  return {
    stopping: early || power?.act === "stop" || state === "stopping",
    stoppable: state === "starting" ? !early : state === "online" && !isHeld(server) && !power?.late,
  };
}
