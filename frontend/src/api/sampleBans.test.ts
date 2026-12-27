import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { spanText } from "../banTime";
import { createSample } from "./sample";
import type { Activity } from "./activity";
import type { Server } from "./types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.setItem("specula-sample-session", "admin");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const sample = createSample();
  const servers = new Map<string, Server>();
  sample.api.connect((e) => {
    if (e.type === "server") servers.set(e.server.id, e.server);
  });
  // Keeps players from coming and going on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  const banned = (id: string) => servers.get(id)!.banned.map((ban) => ban.player);
  const ended = async (): Promise<Activity[]> => (await sample.api.activity({})).entries.filter((e) => e.kind === "banEnded");
  return { ...sample, banned, ended, get: (id: string) => servers.get(id)! };
}

test("a ban ends by itself, once, also on a stopped server, and nobody is named for it", async () => {
  const { api, banned, ended } = setup();
  await api.ban("creative", "Mossfox", "spam", HOUR);
  await vi.advanceTimersByTimeAsync(HOUR - 1000);
  expect(banned("creative")).toEqual(["Mossfox"]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(banned("creative")).toEqual([]);
  await vi.advanceTimersByTimeAsync(DAY);
  expect(await ended()).toMatchObject([{ by: "server", player: "Mossfox", server: { id: "creative" } }]);
  expect((await api.player("creative", "Mossfox"))!.marks![0]).toMatchObject({ action: "ban", lifted: { by: null } });
});

test("only a ban without an end takes them off the whitelist, after the other they can join again", async () => {
  const { api, get } = setup();
  await api.ban("survival", "Mossfox", "", HOUR);
  expect(get("survival").whitelist).toContain("Mossfox");
  await vi.advanceTimersByTimeAsync(2 * HOUR);
  expect(get("survival")).toMatchObject({ whitelist: expect.arrayContaining(["Mossfox"]) });
  expect(get("survival").banned.map((ban) => ban.player)).not.toContain("Mossfox");
  await api.ban("survival", "mossfox", "", HOUR);
  await api.ban("survival", "Mossfox", "");
  expect(get("survival").whitelist).not.toContain("Mossfox");
});

test("forever and longer than a timer can wait do not end early", async () => {
  const { api, banned } = setup();
  await api.ban("creative", "Mossfox", "");
  await api.ban("creative", "lena_baut", "", 7 * DAY);
  await vi.advanceTimersByTimeAsync(6 * DAY);
  expect(banned("creative")).toEqual(["lena_baut", "Mossfox"]);
  await vi.advanceTimersByTimeAsync(DAY);
  expect(banned("creative")).toEqual(["Mossfox"]);
});

test("a clock that jumps is noticed within a minute, a length that is not offered is refused", async () => {
  const { api, banned } = setup();
  await expect(api.ban("creative", "Mossfox", "", 40 * DAY)).rejects.toThrow("length");
  await api.ban("creative", "Mossfox", "", DAY);
  vi.setSystemTime(Date.now() + 2 * DAY);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(banned("creative")).toEqual([]);
});

test("a new ban replaces the old one, an unban and a removed server leave no timer", async () => {
  const { api, banned, ended, get } = setup();
  await api.ban("creative", "Mossfox", "", HOUR);
  await api.ban("creative", "mossfox", "again");
  await vi.advanceTimersByTimeAsync(2 * HOUR);
  expect(get("creative").banned).toEqual([{ player: "mossfox", until: null, reason: "again" }]);
  await api.unban("creative", "Mossfox");
  await api.ban("creative", "Mossfox", "", HOUR);
  await api.unban("creative", "Mossfox");
  await api.ban("creative", "Mossfox", "", HOUR);
  // As a new password would.
  localStorage.setItem("specula-sample-session", JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() }));
  await api.removeServer("creative");
  await vi.advanceTimersByTimeAsync(2 * HOUR);
  expect(await ended()).toEqual([]);
  expect(banned("survival")).toEqual(["xX_griefer_Xx"]);
});

test("what is left is rounded up to its largest unit", () => {
  expect([1, 59 * 60_000, HOUR, 25 * HOUR, 2 * DAY - 1000].map((ms) => spanText(ms, "en"))).toEqual(["1 minute", "59 minutes", "1 hour", "2 days", "2 days"]);
});
