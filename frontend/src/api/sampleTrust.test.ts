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

test("a note is text of at most 200 characters, only line breaks stay", async () => {
  const { api, hands } = createSample();
  for (const fake of [{ evil: 1 }, ["x"], 5, null] as unknown[] as string[]) await expect(api.requestJoin("demo", "Wandervogel", fake)).rejects.toThrow("A note is text");
  expect(await api.requestJoin("demo", "Wandervogel", ` one\u0000\u0007\r\ntwo ${"x".repeat(1_000_000)}`)).toBe("sent");
  const { note } = hands.servers()[0].requests[0];
  expect(note).toMatch(/^one ?\ntwo x+$/);
  expect(note).toHaveLength(200);
});

test("a server that moves to another Discord server ends its links", async () => {
  as("admin");
  const { api, hands } = createSample();
  const { guild } = (await api.settings("survival")).discord;
  const other = (await api.discord())!.guilds.find(({ id }) => id !== guild)!.id;
  await api.saveSettings("survival", { discord: { guild, status: true } });
  expect(await api.invite("demo")).toMatchObject({ status: "open" });
  await api.saveSettings("survival", { discord: { guild: other } });
  expect(await api.requestJoin("demo", "Wandervogel", "")).toBe("expired");
  await api.saveSettings("survival", { discord: { guild } });
  expect(await api.invite("demo")).toEqual({ status: "expired" });
  expect(hands.servers()[0].requests).toHaveLength(2);
});

test("a link stops working once /whitelist is off for its server", async () => {
  as("admin");
  const { api, hands } = createSample();
  expect(await api.invite("demo")).toMatchObject({ status: "open" });
  await api.saveSettings("survival", { discord: { whitelist: false } });
  expect(await api.invite("demo")).toEqual({ status: "expired" });
  expect(await api.requestJoin("demo", "Wandervogel", "")).toBe("expired");
  expect(hands.servers()[0].requests).toHaveLength(2);
});
