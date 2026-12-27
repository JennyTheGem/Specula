import type { Server } from "./api";

/** What it changes on a server, or null when that is so already. */
export type Apply = (server: Server) => Partial<Server> | null;
/** A change the page shows before the backend has told about it. Changes with the same key are about the same thing. */
export type Change = { id: number; serverId: string; key: string; /** When it was made. */ at: number; apply: Apply };

/** Leaves out what the backend has told about by now. Only the oldest change of a key counts as told: a later one can look done just because the one before it is not there yet. */
function open(server: Server, changes: Change[]) {
  const first = new Set<string>();
  return changes.filter(({ key, apply }) => {
    if (first.has(key)) return true;
    if (apply(server) === null) return false;
    first.add(key);
    return true;
  });
}

const over = (server: Server, changes: Change[]) => changes.reduce((now, { apply }) => ({ ...now, ...apply(now) }), server);

/** The waiting changes laid over what the backend told. That itself stays untouched, so a change that fails is only taken off again. */
export function lay(real: Server[], waiting: Change[]) {
  const left: Change[] = [];
  const servers = real.map((server) => {
    const own = open(server, waiting.filter(({ serverId }) => serverId === server.id));
    left.push(...own);
    return own.length ? over(server, own) : server;
  });
  return { servers, waiting: left };
}
