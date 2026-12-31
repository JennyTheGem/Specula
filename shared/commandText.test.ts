import { expect, test } from "vitest";

import { lineProblem, MAX_COMMAND_BYTES } from "./command.ts";
import { playerCommand, safeText, tellAll, typedText } from "./commandText.ts";
import { canBeSeen } from "./text.ts";

const SIGN = "\u200c";
const BEE = "\u{1f41d}";
const half = /\p{Cs}/u;

test.each(["@a", "@e[type=!cow]", "@s", "@p", "@r", "@n", "@@a", "@admin", "@everyone", "mail@example.org", "@a[", "end@", "@", `@${SIGN}a`, `@${SIGN}${SIGN}`])("no selector is left in %j, and it reads back as it was typed", (typed) => {
  const safe = safeText(`Because ${typed}`);
  expect(safe).not.toMatch(/@(?!\u200c)/);
  expect(typedText(safe)).toBe(`Because ${typed}`);
});

test("U+200C that someone typed stays, also in Persian and beside an @", () => {
  const persian = "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645 @a";
  expect(safeText(persian)).toBe(`${persian.slice(0, -1)}${SIGN}a`);
  expect(typedText(safeText(persian))).toBe(persian);
});

test("a text has at most 256 units with the signs, and no half of anything", () => {
  expect(safeText(BEE.repeat(200))).toBe(BEE.repeat(128));
  expect(safeText("@".repeat(200))).toBe(`@${SIGN}`.repeat(128));
  expect(safeText("x".repeat(300))).toBe("x".repeat(256));
  // Right at the cut: the last one that fits, and the first one that does not.
  for (const [two, safe] of [["@", `@${SIGN}`], [BEE, BEE]]) {
    expect(safeText("x".repeat(254) + two + "y")).toBe("x".repeat(254) + safe);
    expect(safeText("x".repeat(255) + two + "y")).toBe("x".repeat(255));
  }
  expect(safeText(`${"x".repeat(254)} @a`)).toBe("x".repeat(254));
});

test("only one line that can be seen goes into a text", () => {
  expect(safeText(" a\r\nstop\0\u2028b\u202e\u2066c\t")).toBe("a stop bc");
  for (const lone of ["\ud83d", "\udc1d"]) expect([safeText(`a${lone}b`), safeText(lone), tellAll(`a${lone}b`)]).toEqual(["ab", "", 'tellraw @a {"text":"ab"}']);
  for (const nothing of ["", "  ", "\n", "\u200b\u2060\ufeff", SIGN, "\u202e"]) expect(safeText(nothing), escape(nothing)).toBe("");
});

test("a line for the chat is JSON that Minecraft can take, whatever the text is", () => {
  expect(tellAll('"}, @a \\\u202e\nstop')).toBe(String.raw`tellraw @a {"text":"\"}, @a \\ stop"}`);
  for (const letter of ["x", '"', "\\", "@", "\u00e4", "\u20ac", BEE, "\0", "\n", "\ud83d", '"\u20ac', `\\${BEE}`, ""]) {
    for (const before of ["", "x", "xx", "xxx"]) {
      const command = tellAll(before + letter.repeat(5000));
      expect(lineProblem(command), escape(letter)).toBeNull();
      const { text } = JSON.parse(command.slice("tellraw @a ".length)) as { text: string };
      expect(text.startsWith(before) && !half.test(text)).toBe(true);
      // As much as fits, not less.
      if (canBeSeen(letter)) expect(new TextEncoder().encode(command).length).toBeGreaterThan(MAX_COMMAND_BYTES - 4);
    }
  }
});

test("a command about a player takes the name and a safe reason", () => {
  expect([playerCommand("kick", "Mossfox", "typed", ""), playerCommand("ban", ".Steve", "server", " griefed @a\nstop ")]).toEqual(["kick Mossfox", `ban .Steve griefed @${SIGN}a stop`]);
  for (const command of ["pardon", "whitelist add", "whitelist remove", "deop"] as const) expect(playerCommand(command, "Mossfox", "typed")).toBe(`${command} Mossfox`);
  // The longest there can be.
  expect(lineProblem(playerCommand("kick", `.${"a".repeat(15)}`, "server", "\u20ac".repeat(300)))).toBeNull();
});

test("a name that is none is refused, never changed", () => {
  const wrong = ["@a", "@e[type=!cow]", "", " ", "a b", "Mossfox\n", "Mossfox\nstop", " Mossfox", "..", "Moss@fox", "W\u00e4ldkauz", "a".repeat(17), `.${"a".repeat(16)}`, ["Mossfox"], null, undefined, 5, {}, true];
  for (const from of ["typed", "server"] as const)
    for (const name of wrong as string[]) {
      for (const command of ["kick", "ban"] as const) expect(() => playerCommand(command, name, from, ""), command).toThrow("Not a player name");
      for (const command of ["pardon", "whitelist add", "whitelist remove", "deop"] as const) expect(() => playerCommand(command, name, from), command).toThrow("Not a player name");
    }
  // A person types neither of these.
  for (const name of [".Steve", "ab"])
    for (const command of ["kick", "ban", "pardon", "whitelist add", "whitelist remove", "deop"] as "deop"[]) {
      expect(() => playerCommand(command, name, "typed"), command).toThrow("Not a player name");
      expect(playerCommand(command, name, "server")).toBe(`${command} ${name}`);
    }
});

test("a text that is no text is refused", () => {
  for (const wrong of [null, 5, ["@a"], {}, true] as unknown as string[]) for (const make of [safeText, tellAll, typedText, (reason: string) => playerCommand("ban", "Mossfox", "typed", reason)]) expect(() => make(wrong)).toThrow();
});
