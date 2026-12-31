import { expect, test } from "vitest";
import { isServerId, newServerId } from "./newServer.ts";

test("every id that is made is one", () => {
  for (const name of ["Survival 2", "", "  ", "ÄÖÜ ß", "../../etc", "a_b--c", "W".repeat(200), "x ".repeat(100), "___"]) {
    expect(isServerId(newServerId(name, () => false)), name).toBe(true);
    let left = 1200;
    expect(isServerId(newServerId(name, () => left-- > 0)), name).toBe(true);
  }
});

test("nothing else is one", () => {
  for (const id of ["", "../x", "a/b", "Survival", "a".repeat(41), "a".repeat(200), "a\0", "a\n", "-a", "a-", "a--b", "a_b", "a.b", "a%2fb", "ä", ["a"], null, undefined, 1]) expect(isServerId(id), String(id)).toBe(false);
});
