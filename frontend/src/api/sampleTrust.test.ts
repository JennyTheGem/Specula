import { beforeEach, expect, test, vi } from "vitest";

import { isBotToken } from "./discord";
import { createSample } from "./sample";
import type { ServerEvent } from "./types";

const FAKES = ["@a", "@a[gamemode=survival]", "Foo Bar\n[Server] fake", "", "ab", "x".repeat(100_000), "https://example.org/join/T0KEN", ["Mossfox"], null];
const as = (name: string) => localStorage.setItem("specula-sample-session", name);
beforeEach(() => as("mira"));

test("only a real player name gets banned, on the whitelist or into a request", async () => {
  const { api, hands } = createSample();
  const { servers } = hands;
  const before = JSON.stringify(servers()[0]);
  for (const fake of FAKES as string[]) {
    await expect(api.ban("survival", fake, "", 3_600_000)).rejects.toThrow("Not a player name");
    await expect(api.allow("survival", fake)).rejects.toThrow("Not a player name");
    await expect(api.requestJoin("demo", fake, "")).rejects.toThrow("Not a player name");
  }
  expect(JSON.stringify(servers()[0])).toBe(before);
  // The link was not used up by them.
  expect(await api.requestJoin("demo", "Wandervogel", "")).toBe("sent");
});

test("a bot token is text", () => {
  expect(isBotToken("a.b.c")).toBe(true);
  for (const fake of [["a.b.c"], null, 5, {}, `a.b.${"c".repeat(200)}`]) expect(isBotToken(fake)).toBe(false);
});

test("after signing out nothing comes in any more", async () => {
  as("admin");
  const { api } = createSample();
  const hear = vi.fn<(event: ServerEvent) => void>();
  const stop = api.connect(hear);
  await api.signOut();
  hear.mockClear();
  as("admin");
  await api.allow("survival", "Wandervogel");
  expect(hear).not.toHaveBeenCalled();
  stop();
});
