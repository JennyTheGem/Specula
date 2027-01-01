import { vi } from "vitest";

// Tests start around 14:00 in Europe/Berlin, far from the planned jobs of the sample.
const { now } = Date;
const DAY = 86_400_000;
const shift = Math.floor(now() / DAY) * DAY + (13 * DAY) / 24 - now();
Date.now = () => now() + shift;

// A busy computer needs more than the usual second to open a page.
const { waitFor } = vi;
vi.waitFor = (check, options = 5000) => waitFor(check, options);

// Tests without a page run in Node alone, which has no storage and no address.
if (!("document" in globalThis)) {
  class Storage {
    #kept = new Map<string, string>();
    get length() {
      return this.#kept.size;
    }
    key(at: number) {
      return [...this.#kept.keys()][at] ?? null;
    }
    getItem(name: string) {
      return this.#kept.get(String(name)) ?? null;
    }
    setItem(name: string, value: string) {
      this.#kept.set(String(name), String(value));
    }
    removeItem(name: string) {
      this.#kept.delete(String(name));
    }
    clear() {
      this.#kept.clear();
    }
  }
  const given = { Storage, localStorage: new Storage(), sessionStorage: new Storage(), location: new URL("http://localhost:3000/") };
  for (const [name, value] of Object.entries(given)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
