import { expect, test } from "vitest";

import { testIcon } from "../../../shared/testIcon.ts";
import { isGameValue, readGame } from "./game";

test("world rules: a percent, the rest is on or off, and no field of another section", () => {
  for (const [key, value] of [["sleepPercent", 0], ["sleepPercent", 100], ["keepInventory", true]] as const) expect([key, value, isGameValue("rules", key, value)]).toEqual([key, value, true]);
  for (const [key, value] of [["sleepPercent", -1], ["sleepPercent", 101], ["sleepPercent", 0.5], ["keepInventory", "true"], ["pvp", true], ["constructor", true]] as const) expect([key, value, isGameValue("rules", key, value)]).toEqual([key, value, false]);
  expect(isGameValue("game", "keepInventory", true)).toBe(false);
});

test("Minecraft settings: each field has its limits", () => {
  const right: [string, unknown][] = [
    ["maxPlayers", 1], ["maxPlayers", 1000], ["idleKick", 0], ["idleKick", 1440], ["spawnProtection", 0], ["spawnProtection", 1000],
    ["worldBorder", 16], ["worldBorder", 29_999_984], ["viewDistance", 3], ["viewDistance", 32], ["simulationDistance", 3], ["simulationDistance", 32],
    ["messageTop", ""], ["messageTop", "ü".repeat(59)], ["messageBottom", "  §aGreen & <b>"], ["difficulty", "peaceful"], ["gameMode", "spectator"], ["pvp", false],
    ["icon", null], ["icon", testIcon()], ["resourcePack", ""], ["resourcePack", "https://packs.example.org/a%20b.zip?v=2"], ["resourcePack", `https://a.example.org/${"x".repeat(478)}`],
  ];
  const wrong: [string, unknown][] = [
    ["maxPlayers", 0], ["maxPlayers", 1001], ["maxPlayers", 2.5], ["maxPlayers", "20"], ["maxPlayers", null], ["maxPlayers", Number.NaN],
    ["idleKick", -1], ["idleKick", 1441], ["spawnProtection", -1], ["spawnProtection", 1001], ["worldBorder", 15], ["worldBorder", 29_999_985],
    ["viewDistance", 2], ["viewDistance", 33], ["simulationDistance", 2], ["simulationDistance", 33],
    ["messageTop", "x".repeat(60)], ["messageTop", "a\nonline-mode=false"], ["messageBottom", "a\rb"], ["messageBottom", "a\u2028b"], ["messageTop", 5],
    ["resourcePack", "http://packs.example.org/a.zip"], ["resourcePack", "https://"], ["resourcePack", "packs.example.org"], ["resourcePack", "javascript:alert(1)//https://a"],
    ["resourcePack", "https://a.example.org/a b.zip"], ["resourcePack", "https://a.example.org/a\nenable-rcon=true"], ["resourcePack", `https://a.example.org/${"x".repeat(479)}`],
    ["icon", ""], ["icon", undefined], ["icon", "https://example.org/icon.png"], ["icon", testIcon().slice(0, -8)], ["difficulty", "extreme"], ["gameMode", "constructor"], ["pvp", "true"], ["whitelist", 1],
    ["seed", "1"], ["hardcore", false], ["onlineMode", false], ["constructor", true], ["__proto__", true],
  ];
  for (const [key, value] of right) expect([key, value, isGameValue("game", key, value)]).toEqual([key, value, true]);
  for (const [key, value] of wrong) expect([key, value, isGameValue("game", key, value)]).toEqual([key, value, false]);
});

test("settings saved before there was an icon have none", () => {
  expect(readGame({ pvp: true })).toEqual({ pvp: true, icon: null });
  expect(readGame({ icon: testIcon() })).toEqual({ icon: testIcon() });
});
