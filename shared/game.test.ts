import { expect, test } from "vitest";

import { testIcon } from "./testIcon.ts";
import { canBeOff, DEFAULT_GAME, DEFAULT_RULES, isFixed, isFixedValue, isGameValue, readGame } from "./game.ts";

test("world rules: a percent, the rest is on or off, and no field of another section", () => {
  for (const [key, value] of [["sleepPercent", 0], ["sleepPercent", 100], ["keepInventory", true]] as const) expect([key, value, isGameValue("rules", key, value)]).toEqual([key, value, true]);
  for (const [key, value] of [["sleepPercent", -1], ["sleepPercent", 101], ["sleepPercent", 0.5], ["keepInventory", "true"], ["pvp", true], ["constructor", true]] as const) expect([key, value, isGameValue("rules", key, value)]).toEqual([key, value, false]);
  expect(isGameValue("game", "keepInventory", true)).toBe(false);
});

test("Minecraft settings: each field has its limits", () => {
  const right: [string, unknown][] = [
    ["maxPlayers", 1], ["maxPlayers", 1000], ["idleKick", 0], ["idleKick", 1440], ["spawnProtection", 0], ["spawnProtection", 1000],
    ["worldBorder", 16], ["worldBorder", 29_999_984], ["viewDistance", 3], ["viewDistance", 32], ["simulationDistance", 3], ["simulationDistance", 32],
    ["messageTop", ""], ["messageTop", "ü".repeat(59)], ["messageBottom", "  §aGreen & <b>"], ["difficulty", "peaceful"], ["gameMode", "spectator"], ["pvp", false], ["showPlayers", true], ["logAddresses", false], ["commandBlocks", true],
    ["icon", null], ["icon", testIcon()], ["resourcePack", ""], ["resourcePack", "https://packs.example.org/a%20b.zip?v=2"], ["resourcePack", `https://a.example.org/${"x".repeat(478)}`],
  ];
  const wrong: [string, unknown][] = [
    ["maxPlayers", 0], ["maxPlayers", 1001], ["maxPlayers", 2.5], ["maxPlayers", "20"], ["maxPlayers", null], ["maxPlayers", Number.NaN],
    ["idleKick", -1], ["idleKick", 1441], ["spawnProtection", -1], ["spawnProtection", 1001], ["worldBorder", 15], ["worldBorder", 29_999_985],
    ["viewDistance", 2], ["viewDistance", 33], ["simulationDistance", 2], ["simulationDistance", 33],
    ["messageTop", "x".repeat(60)], ["messageTop", "a\nonline-mode=false"], ["messageBottom", "a\rb"], ["messageBottom", "a\u2028b"], ["messageTop", 5],
    ["resourcePack", "http://packs.example.org/a.zip"], ["resourcePack", "https://"], ["resourcePack", "packs.example.org"], ["resourcePack", "javascript:alert(1)//https://a"],
    ["resourcePack", "https://a.example.org/a b.zip"], ["resourcePack", "https://a.example.org/a\nenable-rcon=true"], ["resourcePack", `https://a.example.org/${"x".repeat(479)}`],
    ["icon", ""], ["icon", undefined], ["icon", "https://example.org/icon.png"], ["icon", testIcon().slice(0, -8)], ["difficulty", "extreme"], ["gameMode", "constructor"], ["pvp", "true"], ["whitelist", 1], ["showPlayers", "false"], ["logAddresses", null], ["commandBlocks", 1],
    ["seed", "1"], ["hardcore", false], ["onlineMode", false], ["constructor", true], ["__proto__", true],
  ];
  for (const [key, value] of right) expect([key, value, isGameValue("game", key, value)]).toEqual([key, value, true]);
  for (const [key, value] of wrong) expect([key, value, isGameValue("game", key, value)]).toEqual([key, value, false]);
});

test("every default is one that could be saved, or fixed with the world", () => {
  for (const [key, value] of Object.entries(DEFAULT_GAME)) expect([key, isFixed(key) ? isFixedValue(key, value) : isGameValue("game", key, value)]).toEqual([key, true]);
  for (const [key, value] of Object.entries(DEFAULT_RULES)) expect([key, isGameValue("rules", key, value)]).toEqual([key, true]);
  expect(Object.keys(DEFAULT_GAME).filter(isFixed)).toEqual(["seed", "hardcore"]);
});

test("a seed is one line of text, hardcore is on or off", () => {
  for (const [key, value] of [["seed", ""], ["seed", "1".repeat(200)], ["hardcore", true]] as const) expect([key, value, isFixedValue(key, value)]).toEqual([key, value, true]);
  for (const [key, value] of [["seed", "1".repeat(201)], ["seed", "a\nb"], ["seed", 7], ["hardcore", 1], ["pvp", true]] as const) expect([key, value, isFixedValue(key, value)]).toEqual([key, value, false]);
});

test("settings saved before there was an icon have none, and the later switches are off", () => {
  expect(readGame({ pvp: true })).toEqual({ pvp: true, icon: null, showPlayers: false, logAddresses: false, commandBlocks: false });
  const all = { icon: testIcon(), showPlayers: true, logAddresses: true, commandBlocks: true };
  expect(readGame(all)).toEqual(all);
});

test("names and addresses can be hidden only from the version on that knows it", () => {
  expect(["1.12.2", "1.16.5", "1.18", "1.18.2", "26.4.1"].map((version) => canBeOff("showPlayers", version))).toEqual([false, false, true, true, true]);
  expect(["1.20", "1.20.1", "1.20.2", "1.21.11", "26.3"].map((version) => canBeOff("logAddresses", version))).toEqual([false, false, true, true, true]);
});
