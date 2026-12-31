import { beforeEach, expect, test, vi } from "vitest";

import { MAX_PAGE_REPORTS, MAX_REPORT, MAX_REPORTS } from "../reports";
import { createSample } from "./sample";
import { SAMPLE_ICON } from "./sampleIcon";
import { DEFAULT_STATUS_PAGE } from "./statusPage";
import type { Api, Report, Server, ServerEvent, TypedReport } from "./types";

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
  hands.change("survival", { reports: [{ id: "x", from: "discord", player: "Nobody_1", discord: null, by: "lena.b", at: 1, text: "Hi" }] });
  expect(await api.player("survival", "nobody_1")).toMatchObject({ name: "Nobody_1", played: null });
  as("jonas");
  expect(await api.player("survival", "Nobody_1")).toBeNull();
});

const NAMES = { by: "Waldkauz", player: "TinkerTom" };
const typed = (patch: object = {}) => ({ ...NAMES, text: "Took my boat", ...patch }) as TypedReport;
const publish = (on = true, id = "survival") => hands.setPages(id, { report: { public: on } });
const fromPage = () => real().reports!.filter((r) => r.from === "page");

test("the report page is off at first and for older settings, and then no different from a server that is not there", async () => {
  as("admin");
  expect((await api.settings("survival")).report).toEqual({ public: false });
  hands.setPages("survival", { report: undefined });
  expect((await api.settings("survival")).report).toEqual({ public: false });
  hands.saveSession("");
  for (const id of ["survival", "no-such-server", "constructor"]) expect([await api.reportPage(id), await api.report(id, typed())]).toEqual([null, "gone"]);
  expect(real().reports).toHaveLength(2);
  as("mira");
  await expect(api.saveSettings("survival", { report: { public: true } })).rejects.toThrow();
  as("admin");
  await expect(api.saveSettings("survival", { report: { public: "yes" as never } })).rejects.toThrow();
  expect(await api.saveSettings("survival", { report: { public: true } })).toMatchObject({ report: { public: true } });
  hands.saveSession("");
  expect(await api.reportPage("survival")).toEqual({ name: "Survival", accent: null, icon: SAMPLE_ICON });
  publish(false);
  expect([await api.reportPage("survival"), await api.report("survival", typed())]).toEqual([null, "gone"]);
});

test("a removed server answers like one that was never there, also when it goes while someone writes", async () => {
  as("admin");
  publish(true, "creative");
  expect(await api.reportPage("creative")).not.toBeNull();
  const late = api.report("creative", typed());
  await api.removeServer("creative");
  expect([await late, await api.reportPage("creative"), await api.report("creative", typed())]).toEqual(["gone", null, "gone"]);
});

test("a stranger's report reaches moderators, not helpers, and says it came from the page", async () => {
  publish();
  hands.saveSession("");
  // Known, unknown and banned names all hear the same, whoever wrote it.
  for (const names of [NAMES, { by: "Waldkauz", player: "Nobody_1" }, { by: "xX_griefer_Xx", player: "xX_griefer_Xx" }]) expect(await api.report("survival", typed(names))).toBe("sent");
  as("mira");
  expect(seen()!.server.reports!.slice(0, 3)).toMatchObject([
    { from: "page", player: "xX_griefer_Xx", by: "xX_griefer_Xx", discord: null },
    { from: "page", player: "Nobody_1" },
    { from: "page", player: "TinkerTom", by: "Waldkauz", text: "Took my boat" },
  ]);
  await api.closeReport("survival", fromPage()[2].id);
  as("jonas");
  expect(seen()!.server.reports).toBeNull();
  as("admin");
  const [entry] = (await api.activity({})).entries;
  expect(entry).toMatchObject({ kind: "reportClosed", player: "TinkerTom" });
  expect(JSON.stringify(entry)).not.toMatch(/Waldkauz|boat/);
});

test("names and texts that are none are refused", async () => {
  publish();
  for (const name of ["", "ab", "a".repeat(17), "@a", "Tinker Tom", "Tinker\n", "Wäldkauz", null]) {
    for (const key of ["by", "player"]) await expect(api.report("survival", typed({ [key]: name })), String(name)).rejects.toThrow();
  }
  for (const text of ["", "  ", "a".repeat(MAX_REPORT + 1), "a\u0000b", "a\u001b[31m", "a\rb", "\u200b\u200b", "\u3164", "\u2800\u034f", `a${"\n".repeat(400)}b`, "a\n".repeat(20) + "a", 5, null]) await expect(api.report("survival", typed({ text })), JSON.stringify(text)).rejects.toThrow();
  expect(fromPage()).toEqual([]);
  for (const text of ["a".repeat(MAX_REPORT - 2) + "\nb", "a\n".repeat(19) + "a"]) expect(await api.report("survival", typed({ text }))).toBe("sent");
});

test("the fourth in an hour waits, over all servers, and a refused one does not count", async () => {
  publish();
  publish(true, "creative");
  await expect(api.report("survival", typed({ text: "" }))).rejects.toThrow();
  const now = vi.spyOn(Date, "now").mockReturnValue(1e12);
  for (const id of ["survival", "creative", "survival"]) expect(await api.report(id, typed())).toBe("sent");
  expect(await api.report("survival", typed())).toBe("later");
  now.mockReturnValue(1e12 + 3_599_999);
  expect(await api.report("creative", typed())).toBe("later");
  now.mockReturnValue(1e12 + 3_600_000);
  expect(await api.report("survival", typed())).toBe("sent");
  expect(fromPage()).toHaveLength(3);
  now.mockRestore();
});

test("50 open ones from the page are the most, and those from Discord do not count", async () => {
  publish();
  const some = (from: Report["from"], count: number): Report[] => Array.from({ length: count }, (_, i) => ({ id: `${from}${i}`, from, player: "TinkerTom", discord: null, by: "x", at: 1, text: "Hi" }));
  hands.change("survival", { reports: [...some("discord", MAX_REPORTS), ...some("page", MAX_PAGE_REPORTS - 1)] });
  expect(await api.report("survival", typed())).toBe("sent");
  expect(await api.report("survival", typed())).toBe("later");
  expect(fromPage()).toHaveLength(MAX_PAGE_REPORTS);
  as("mira");
  await api.closeReport("survival", "page0");
  expect(await api.report("survival", typed())).toBe("sent");
});

test("either way keeps the list open, and switched off the open ones stay until they are closed", async () => {
  const at = (id: string) => hands.servers().find((s) => s.id === id)!.reports;
  as("admin");
  expect(at("creative")).toBeNull();
  await api.saveSettings("creative", { report: { public: true } });
  expect(at("creative")).toEqual([]);
  await api.report("creative", typed());
  await api.saveSettings("creative", { report: { public: false } });
  expect(at("creative")).toHaveLength(1);
  await api.closeReport("creative", at("creative")![0].id);
  expect(at("creative")).toBeNull();
  // The bot leaving does not close the list while the page is on.
  publish();
  for (const id of ["p1", "p2"]) await api.closeReport("survival", id);
  hands.showBot("none");
  expect(real().reports).toEqual([]);
  publish(false);
  expect(real().reports).toBeNull();
});

test("the status page tells about the report page only while both are on", async () => {
  const parts = { ...DEFAULT_STATUS_PAGE.parts, report: true };
  const told = async () => "report" in (await api.status("survival"))!;
  expect(DEFAULT_STATUS_PAGE.parts.report).toBe(false);
  publish();
  expect(await told()).toBe(false);
  hands.setPages("survival", { status: { ...DEFAULT_STATUS_PAGE, public: true, parts } });
  expect(await told()).toBe(true);
  publish(false);
  expect(await told()).toBe(false);
});
