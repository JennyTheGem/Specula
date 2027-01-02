import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { call } from "./api/call";
import { backendNow, setClock } from "./clock";

beforeEach(() => vi.useFakeTimers({ now: 1_800_000_000_250 }));
afterEach(() => {
  setClock(Date.now());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("each answer says what time it is at the backend, one without a time changes nothing", async () => {
  const answer = (ahead: number | null) => {
    vi.stubGlobal("fetch", async () => new Response("1", ahead === null ? {} : { headers: { date: new Date(Date.now() + ahead).toUTCString() } }));
    return call("GET", "/api/session");
  };
  const off = () => backendNow() - Date.now();
  for (const ahead of [60_000, -60_000, 86_400_000]) {
    await answer(ahead);
    expect(off()).toBeGreaterThanOrEqual(ahead);
    expect(Math.abs(off() - ahead)).toBeLessThan(1000);
    await answer(null);
    expect(Math.abs(off() - ahead)).toBeLessThan(1000);
  }
  // Its time has whole seconds only: a right clock stays as it is.
  for (const ahead of [0, 900, -1500]) {
    await answer(ahead);
    expect(off()).toBe(0);
  }
});

test("2.5 seconds off it counts steadily, the whole seconds of the answers do not make it jump", () => {
  const start = Date.now();
  const seen = new Set<number>();
  for (let i = 0; i < 12; i++) {
    vi.setSystemTime(start + i * 700);
    setClock(Math.floor((Date.now() + 2500) / 1000) * 1000);
    seen.add(backendNow() - Date.now());
  }
  // At most one step, once the difference is big enough to count.
  seen.delete(0);
  expect(seen.size).toBe(1);
});
