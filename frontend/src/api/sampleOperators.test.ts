import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createSample } from "./sample";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);
/** Removing and forgetting ask for the password unless it was just typed. */
const justSignedIn = () => as(JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() }));

beforeEach(() => {
  vi.useFakeTimers();
  // Nobody comes or goes on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  as("admin");
});
afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const { api, hands } = createSample();
  const server = (id = "survival") => hands.servers().find((s) => s.id === id)!;
  const newest = async () => (await api.activity({})).entries[0];
  return { api, hands, server, newest };
}

test("only an admin takes operator away, in any letter case, and only once", async () => {
  const { api, server, newest } = setup();
  for (const name of ["mira", "jonas", ""]) {
    as(name);
    await expect(api.deop("survival", "Mossfox")).rejects.toThrow();
  }
  as("admin");
  await api.deop("creative", "LENA_BAUT");
  expect(server("creative").operators).toEqual(["Mossfox"]);
  const entry = await newest();
  expect(entry).toMatchObject({ kind: "deopped", player: "lena_baut", by: { name: "admin" }, server: { id: "creative" } });
  await api.deop("creative", "lena_baut");
  expect((await newest()).id).toBe(entry.id);
});

test("not while it starts, stops or gets a backup back", async () => {
  const { api, hands, server } = setup();
  for (const state of ["starting", "stopping"] as const) {
    hands.change("survival", { state });
    await expect(api.deop("survival", "Mossfox")).rejects.toThrow(state);
  }
  hands.change("survival", { state: "offline", restoring: { id: "b", at: 1 } });
  await expect(api.deop("survival", "Mossfox")).rejects.toThrow("restored");
  expect(server().operators).toEqual(["Mossfox"]);
  // Just off, it works.
  hands.change("survival", { restoring: null });
  await api.deop("survival", "Mossfox");
  expect(server().operators).toEqual([]);
});

test("op and deop in the console answer as Minecraft does, the settings are told and maintenance agrees", async () => {
  const { api, server } = setup();
  const heard: string[] = [];
  const stop = api.connect((event) => (event.type === "log" ? heard.push(...event.lines.map((l) => l.message)) : event.type === "settings" && heard.push("settings")));
  heard.length = 0;
  await api.command("survival", "op tinkertom");
  expect(server().operators).toEqual(["Mossfox", "TinkerTom"]);
  expect((await api.maintenance("survival")).operators).toEqual(["Mossfox", "TinkerTom"]);
  await api.command("survival", "op TinkerTom");
  await api.command("survival", "deop TinkerTom");
  await api.command("survival", "deop TinkerTom");
  await api.command("survival", "op @a");
  expect(server().operators).toEqual(["Mossfox"]);
  expect(heard.filter((text) => !text.startsWith(">"))).toEqual(["Made TinkerTom a server operator", "settings", "Nothing changed. The player already is an operator", "Made TinkerTom no longer a server operator", "settings", "Nothing changed. The player is not an operator", "That player does not exist"]);
  stop();
});

test("an operator nobody else knows has a page for admins, with nothing to forget", async () => {
  const { api, hands } = setup();
  hands.change("survival", { operators: ["Eulenspiegel"] });
  expect(await api.player("survival", "eulenspiegel")).toMatchObject({ name: "Eulenspiegel", played: null, onlyBan: true });
  as("mira");
  expect(await api.player("survival", "Eulenspiegel")).toBeNull();
});

test("a removed server takes its operators along", async () => {
  const { api, hands } = setup();
  justSignedIn();
  hands.change("creative", { state: "offline", operators: ["Eulenspiegel"] });
  expect(await api.player("survival", "Eulenspiegel")).toBeNull();
  await api.removeServer("creative");
  await expect(api.deop("creative", "Eulenspiegel")).rejects.toThrow();
  await expect(api.forgetPlayer("Eulenspiegel")).rejects.toThrow("unknown");
});

test("forgetting an operator deletes the rest and leaves the operator entry", async () => {
  const { api, hands, server } = setup();
  justSignedIn();
  hands.change("survival", { operators: ["Birkenrinde"] });
  expect(await api.player("survival", "Birkenrinde")).not.toHaveProperty("onlyBan");
  await api.forgetPlayer("birkenrinde");
  expect(server().whitelist).not.toContain("Birkenrinde");
  expect(server().operators).toEqual(["Birkenrinde"]);
  expect(await api.player("survival", "Birkenrinde")).toMatchObject({ name: "Birkenrinde", onlyBan: true });
  await expect(api.forgetPlayer("Birkenrinde")).rejects.toThrow("unknown");
});

test("two admins at the same time take it away once", async () => {
  const { api, server } = setup();
  const first = api.deop("survival", "Mossfox");
  as("owner");
  await Promise.all([first, api.deop("survival", "mossfox")]);
  expect(server().operators).toEqual([]);
  expect((await api.activity({})).entries.filter((entry) => entry.kind === "deopped")).toMatchObject([{ by: { name: "admin" } }]);
});
