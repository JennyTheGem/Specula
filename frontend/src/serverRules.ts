export { nameProblem } from "../../shared/text.ts";

// The forms and the backend ask the same questions.

const isSame = (a: unknown, b: unknown) => a === b || (typeof a === "object" && JSON.stringify(a) === JSON.stringify(b));

/** The values that are not the same in `from`. */
export function differing<T extends object>(values: Partial<T>, from: T) {
  return Object.fromEntries(Object.entries(values).filter(([key, value]) => !isSame(value, from[key as keyof T]))) as Partial<T>;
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
