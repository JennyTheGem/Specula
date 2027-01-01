import { expect, test } from "vitest";
import { isBotToken, nameProblem, plain, plainLines } from "./text.ts";

test.each([
  ["a.b.c", true],
  ["MTk4.G-x_.abc-DEF", true],
  ["", false],
  ["a.b", false],
  ["a.b.c.d", false],
  ["a.b.c ", false],
  ["a. .c", false],
  [`${"a".repeat(200)}.b.c`, false],
])("the token %s is one: %s", (token, ok) => expect(isBotToken(token)).toBe(ok));

test("a server's name is short, visible and free", () => {
  const others = [{ name: "Survival" }];
  expect(["Creative", "x".repeat(32), " survival ", "", "  ", "x".repeat(33), "a\u0007b"].map((name) => nameProblem(name, others))).toEqual([
    undefined,
    undefined,
    "servers.nameTaken",
    ...Array(4).fill("setup.serverNameError"),
  ]);
});

test("a server's name that nobody can see, or that looks like another one, is none", () => {
  const problem = (name: string) => nameProblem(name, [{ name: "Sky Block" }]);
  for (const name of ["\u200b", " \u200b\u2060 ", "\u3164", "\u202ekcolB ykS\u202c", "Sky\u2066"]) expect([name, problem(name)]).toEqual([name, "setup.serverNameError"]);
  for (const name of ["Sky\u200b Block", "\ufeffsky block", "Sky\u00a0Block", "Sky  Block", "Sky Block\u2800", "Sky\ufffc Block"]) expect([name, problem(name)]).toEqual([name, "servers.nameTaken"]);
  for (const name of ["Cafe\u0301", "Cafe\u034f\u0301"]) expect([name, nameProblem("Caf\u00e9", [{ name }])]).toEqual([name, "servers.nameTaken"]);
  // These need such a character to look right.
  for (const name of ["\u{1f469}\u200d\u{1f33e}", "\u2764\ufe0f", "\u0645\u06cc\u200c\u0631\u0648\u0645", "Skyblock", "Sky Block\u00b2"]) expect([name, problem(name)]).toEqual([name, undefined]);
});

test("typed text is one line without control characters, and never longer than allowed", () => {
  expect(plain("  a\r\nb\u0007c\u2028d  ", 50)).toBe("a b c d");
  expect(plain("🐝🐝🐝", 2)).toBe("🐝🐝");
  expect(plainLines("a\r\nb\u0007c", 50)).toBe("a\nb c");
});

test("what turns the reading direction goes, Arabic and Hebrew stay as they are", () => {
  for (const turn of "\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069") {
    expect(plain(`${turn}a${turn}\n${turn}b${turn}`, 50), escape(turn)).toBe("a b");
    expect(plainLines(`${turn}a${turn}\r${turn}\nb${turn}`, 50), escape(turn)).toBe("a\nb");
    expect(plain(`${turn}${"x".repeat(50)}`, 50)).toHaveLength(50);
  }
  // With their own marks U+200E, U+200F and U+061C, and U+200C as Persian has it.
  for (const text of ["\u0645\u0631\u062d\u0628\u0627 Mossfox\u200f!", "\u05e9\u05dc\u05d5\u05dd (1.21)\u200e", "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645 \u061c5"]) expect([plain(text, 50), plainLines(text, 50)]).toEqual([text, text]);
});
