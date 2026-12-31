import { expect, test } from "vitest";

import { MAX_MOD, MAX_MOD_NAME, modProblem, shownName } from "./mods.ts";

const of = (name: string, size = 1000) => modProblem({ name, size });

test.each(["a.jar", "quiet-minecarts-1.4.2+26.4.jar", "[Fabric] Soft Rain (1.2).jar", "_x.jar", "console.jar", "com10.jar", "lpt.jar"])("%s is fine", (name) => {
  expect(of(name)).toBeNull();
});

test.each([
  ["type", ["a.zip", "a", "", "a.jar.disabled", "a.JAR", "a.jar/b", "a.jar "]],
  ["name", ["../x.jar", "a/b.jar", "a\\b.jar", ".jar", ".hidden.jar", "-rf.jar", " a.jar", "<b>x</b>.jar", "a:b.jar", "ä.jar", "a\u202Egnp.jar", "a\nb.jar", "a\0.jar"]],
  ["reserved", ["con.jar", "CON.jar", "nul.1.jar", "com1.jar", "LPT9.x.jar", "aux .jar"]],
] as const)("%s", (why, names) => {
  for (const name of names) expect([name, of(name)]).toEqual([name, why]);
});

test("the limits hold to the letter and the byte", () => {
  const long = (length: number) => `${"a".repeat(length - 4)}.jar`;
  expect(of(long(MAX_MOD_NAME))).toBeNull();
  expect(of(long(MAX_MOD_NAME + 1))).toBe("long");
  expect(of("a.jar", MAX_MOD)).toBeNull();
  expect(of("a.jar", MAX_MOD + 1)).toBe("size");
  expect([of("a.jar", 0), of("a.jar", NaN)]).toEqual(["empty", "empty"]);
});

test("what a name hides is shown", () => {
  expect(shownName("evil\u202Egpj\n\u200B\0.jar")).toBe("evil\uFFFDgpj\uFFFD\uFFFD\uFFFD.jar");
  expect(shownName("[Fabric] Späte 雨 1.2+a_(b).jar")).toBe("[Fabric] Späte 雨 1.2+a_(b).jar");
});
