import { expect, test } from "vitest";

import { asTyped, lineProblem, MAX_COMMAND_BYTES, tidyCommand } from "./command.ts";

test("a command is one line of at most 1400 bytes, however few letters that is", () => {
  expect(MAX_COMMAND_BYTES).toBe(1400);
  expect([lineProblem("x".repeat(1400)), lineProblem("ä".repeat(700)), lineProblem("😀".repeat(350))]).toEqual([null, null, null]);
  expect([lineProblem("x".repeat(1401)), lineProblem("ä".repeat(700) + "x"), lineProblem("😀".repeat(351)), lineProblem("x".repeat(5_000_000))]).toEqual(["long", "long", "long", "long"]);
  for (const bad of ["", "say a\nstop", "say a\rstop", "say a\0", "say\ta", "say a\u2028b", undefined, 5, ["list"]]) expect(lineProblem(bad), String(bad)).toBe("command");
});

test("the slash of a mod's own command goes along and counts", () => {
  expect(asTyped(tidyCommand(" //wand "))).toBe("//wand");
  expect(asTyped(tidyCommand("/list"))).toBe("list");
  expect(tidyCommand("give\tMossfox\tdiamond")).toBe("give Mossfox diamond");
  for (const unseen of ["\t", "\0", "\x1b", "\x7f", "\u0085", "\u2028", "\u2029"]) expect(tidyCommand(`${unseen}/say one${unseen}two${unseen}`), escape(unseen)).toBe("say one two");
  expect([lineProblem(tidyCommand("say a\nstop")), lineProblem(tidyCommand("say a\r\nstop"))]).toEqual(["command", "command"]);
  expect([lineProblem("/" + "x".repeat(MAX_COMMAND_BYTES - 2)), lineProblem("/" + "x".repeat(MAX_COMMAND_BYTES - 1))]).toEqual([null, "long"]);
});
