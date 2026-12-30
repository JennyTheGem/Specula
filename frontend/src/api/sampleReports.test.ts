import { beforeEach, expect, test } from "vitest";

import { createSample } from "./sample";
import type { Api, Server, ServerEvent } from "./types";

let api: Api;
let hands: ReturnType<typeof createSample>["hands"];
let events: ServerEvent[];
const as = (name: string) => {
  hands.saveSession(name);
  events = [];
  api.connect((event) => events.push(event));
};
const seen = () => events.findLast((e) => e.type === "server" && e.server.id === "survival") as { server: Server } | undefined;
const real = () => hands.servers().find((s) => s.id === "survival")!;

beforeEach(() => {
  localStorage.clear();
  ({ api, hands } = createSample());
});

test("a moderator closes a report once, and the log names only who it was about", async () => {
  as("mira");
  await api.closeReport("survival", "p1");
  expect([real().reports!.map((r) => r.id), seen()!.server.reports!.map((r) => r.id)]).toEqual([["p2"], ["p2"]]);
  await expect(api.closeReport("survival", "p1")).rejects.toThrow("already");
  as("admin");
  const [entry] = (await api.activity({})).entries;
  expect(entry).toMatchObject({ kind: "reportClosed", player: "TinkerTom", by: { name: "mira" } });
  expect(JSON.stringify(entry)).not.toMatch(/lena\.b|iron/);
});

test("a helper gets no reports and closes none", async () => {
  as("jonas");
  hands.change("survival", { cpu: 1 });
  expect(seen()!.server.reports).toBeNull();
  await expect(api.closeReport("survival", "p1")).rejects.toThrow();
  expect(real().reports).toHaveLength(2);
});

test("a kick or a ban closes no report", async () => {
  as("mira");
  await api.kick("survival", "TinkerTom", "");
  await api.ban("survival", "TinkerTom", "", null);
  expect(real().reports).toHaveLength(2);
});

test("it is on at first, and switched off the open ones stay until they are closed", async () => {
  as("admin");
  expect((await api.settings("survival")).discord.report).toBe(true);
  await api.saveSettings("survival", { discord: { report: false } });
  expect(real().reports).toHaveLength(2);
  await api.closeReport("survival", "p1");
  await api.closeReport("survival", "p2");
  expect(real().reports).toBeNull();
  await api.saveSettings("survival", { discord: { report: true } });
  expect(real().reports).toEqual([]);
  await expect(api.saveSettings("survival", { discord: { report: "yes" as never } })).rejects.toThrow();
});

test("there are none without a Discord server or a bot that works", async () => {
  as("admin");
  expect(hands.servers().find((s) => s.id === "creative")!.reports).toBeNull();
  await api.closeReport("survival", "p1");
  await api.closeReport("survival", "p2");
  expect(real().reports).toEqual([]);
  hands.showBot("offline");
  expect(real().reports).toEqual([]);
  hands.showBot("none");
  expect(real().reports).toBeNull();
  hands.showBot("online");
  expect(real().reports).toEqual([]);
});

test("someone who was only reported has a page for the team", async () => {
  as("mira");
  hands.change("survival", { reports: [{ id: "x", player: "Nobody_1", discord: null, by: "lena.b", at: 1, text: "Hi" }] });
  expect(await api.player("survival", "nobody_1")).toMatchObject({ name: "Nobody_1", played: null });
  as("jonas");
  expect(await api.player("survival", "Nobody_1")).toBeNull();
});
