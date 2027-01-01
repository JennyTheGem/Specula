import type { Server } from "../../../shared/server";
import { call, path } from "./call";
import { ApiError } from "./confirm";
import type { Api } from "./types";

type Action = "start" | "stop" | "restart";
/** moved: it was seen on its way, so the next state where it stands is the end. starts: it was on its way up. */
type Waiter = { id: string; action: Action; moved: boolean; starts: boolean; end: (error?: ApiError) => void };

const isMoving = (state: Server["state"]) => state === "starting" || state === "stopping";

/** Start, stop and restart. The backend answers once it began, the end comes with the live data: also after the live data broke off, since it begins with every server. */
export function createPower(connect: Api["connect"]) {
  const waiters = new Set<Waiter>();
  const fail = (id?: string) => waiters.forEach((one) => (id === undefined || one.id === id) && one.end(new ApiError("failed")));

  function look({ id, state, trouble }: Pick<Server, "id" | "state" | "trouble">) {
    for (const one of waiters) {
      if (one.id !== id) continue;
      // Someone stopped it before it was up, so nothing failed.
      if (state === "stopping" && one.starts) one.end();
      else if (isMoving(state)) [one.moved, one.starts] = [true, one.action !== "stop" && state === "starting"];
      // Also one that crashed meanwhile is off.
      else if (one.moved) one.end(trouble !== "notStopped" && (state === "online") === (one.action !== "stop") ? undefined : new ApiError("failed"));
    }
  }

  async function power(id: string, action: Action) {
    const address = `${path`/api/servers/${id}`}/${action}`;
    let end!: Waiter["end"];
    const ended = new Promise<ApiError | undefined>((resolve) => (end = resolve));
    // Before the call: the live data can be faster than its answer.
    const mine: Waiter = { id, action, moved: false, starts: false, end };
    waiters.add(mine);
    try {
      const { state } = await call<{ state: Server["state"] }>("POST", address);
      mine.moved = true;
      mine.starts ||= state === "starting";
      // Nothing was to do.
      if (!isMoving(state)) look({ id, state, trouble: null });
      const error = await ended;
      if (error) throw error;
    } finally {
      waiters.delete(mine);
    }
  }

  return {
    start: (id: string) => power(id, "start"),
    stop: (id: string) => power(id, "stop"),
    restart: (id: string) => power(id, "restart"),
    /** Someone else signs in: the next person waits for nothing of the last one. */
    drop: () => fail(),
    connect: ((onEvent) =>
      connect((event) => {
        // The page first, so that it has the new state when a button stops waiting.
        onEvent(event);
        if (event.type === "server") look(event.server);
        else if (event.type === "removed") fail(event.serverId);
        else if (event.type === "ended") fail();
      })) satisfies Api["connect"],
  };
}
