import type { Server } from "./api/types";

// The forms and the backend ask the same questions.

const isSame = (a: unknown, b: unknown) => a === b || (typeof a === "object" && JSON.stringify(a) === JSON.stringify(b));

/** The values that are not the same in `from`. */
export function differing<T extends object>(values: Partial<T>, from: T) {
  return Object.fromEntries(Object.entries(values).filter(([key, value]) => !isSame(value, from[key as keyof T]))) as Partial<T>;
}

/** The text that says what is wrong with a server's name. */
export function nameProblem(name: string, others: Pick<Server, "name">[]) {
  const wanted = name.trim().toLowerCase();
  if (!wanted || wanted.length > 32 || /\p{Cc}/u.test(wanted)) return "setup.serverNameError";
  return others.some((s) => s.name.toLowerCase() === wanted) ? "servers.nameTaken" : undefined;
}

const ADDRESS = /^(?:\[[\da-f:.]+\]|[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*)(?::(\d{1,5}))?$/iu;

/** A name or IP address, with or without a port. */
export function isAddress(address: string) {
  const match = address.length <= 255 ? ADDRESS.exec(address) : null;
  const port = Number(match?.[1] ?? 25565);
  return match !== null && port >= 1 && port <= 65535;
}

export const KEEP_LIMITS = { min: 1, max: 100 };
/** How many backups a server may keep. */
export const isKeep = (value: unknown) => Number.isInteger(value) && Number(value) >= KEEP_LIMITS.min && Number(value) <= KEEP_LIMITS.max;
