import type { Api, ServerEvent } from "./types";

/** Every kind of event there is. The type asks for a new one. */
const TYPES: Record<ServerEvent["type"], true> = { server: true, log: true, removed: true, usage: true, settings: true, sessions: true, activity: true, calls: true, skins: true, discord: true, owner: true, ownCopy: true, accounts: true, disk: true, password: true, minecraftName: true, ended: true, ready: true, lost: true };
/** So long the first event may take. */
export const FIRST = 30_000;

/** The event in a message, null when it is none. */
function eventIn(text: unknown): ServerEvent | null {
  try {
    const event: unknown = JSON.parse(String(text));
    const { type } = Object(event) as { type?: unknown };
    return typeof type === "string" && Object.hasOwn(TYPES, type) ? (event as ServerEvent) : null;
  } catch {
    return null;
  }
}

const isLast = (event: ServerEvent) => event.type === "ended" || event.type === "lost" || (event.type === "password" && !event.own);

/** The live data. It ends with the first error: the store connects again, never the browser by itself, or what comes then would be added to what is there. */
export const connect: Api["connect"] = (onEvent) => {
  const source = new EventSource("/api/events");
  const stop = () => {
    clearTimeout(timer);
    source.onmessage = source.onerror = null;
    source.close();
  };
  const lose = () => {
    stop();
    onEvent({ type: "lost" });
  };
  const timer = setTimeout(lose, FIRST);
  source.onerror = lose;
  source.onmessage = ({ data }) => {
    const event = eventIn(data);
    if (!event) return;
    clearTimeout(timer);
    if (isLast(event)) stop();
    onEvent(event);
  };
  return stop;
};
