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

test("typed text is one line without control characters, and never longer than allowed", () => {
  expect(plain("  a\r\nb\u0007c\u2028d  ", 50)).toBe("a b c d");
  expect(plain("🐝🐝🐝", 2)).toBe("🐝🐝");
  expect(plainLines("a\r\nb\u0007c", 50)).toBe("a\nb c");
});
