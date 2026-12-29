import { expect, test } from "vitest";
import { can, isPassword, isRaise, isUserName, roleOn } from "./access.ts";

test("a name has exactly the plain letters, digits, dot, dash and underscore", () => {
  const fine = Array.from({ length: 0x110000 }, (_, code) => String.fromCodePoint(code)).filter((letter) => isUserName(`a${letter}b`));
  expect(fine.join("")).toBe("-.0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz");
});

test.each([
  ["abc", true],
  ["a".repeat(32), true],
  ["ab", false],
  ["a".repeat(33), false],
  ["mira\n", false],
  [["mira"], false],
  [null, false],
])("%j is a name: %s", (name, ok) => expect(isUserName(name)).toBe(ok));

test.each([
  ["a password has 10 to 200 characters", "0123456789", true],
  ["9 are too few", "012345678", false],
  ["200 are fine", "x".repeat(200), true],
  ["201 are too many", "x".repeat(201), false],
  ["emojis count once", "🐝".repeat(9), false],
  ["ä typed as two counts once", "a\u0308".repeat(9), false],
  ["8 are left without the name", "MAX-max-12345", false],
  ["a longer one may hold the name", "Maximum-headroom", true],
  ["the name's dot is only a dot", "0123456789", true, "..."],
  ["a list is no password", ["0123456789"], false],
])("%s", (_, password, ok, name = "max") => expect(isPassword(password, name)).toBe(ok));

test("only giving a role or raising it is a raise", () => {
  const all = [null, "helper", "moderator"] as const;
  expect(all.flatMap((before) => all.map((after) => [before, after, isRaise(before, after)]))).toEqual([
    [null, null, false],
    [null, "helper", true],
    [null, "moderator", true],
    ["helper", null, false],
    ["helper", "helper", false],
    ["helper", "moderator", true],
    ["moderator", null, false],
    ["moderator", "helper", false],
    ["moderator", "moderator", false],
  ]);
});

test("rights come only from the own roles", () => {
  const helper = { id: "1", name: "jonas", admin: false, servers: { survival: "helper" as const }, ownPassword: true };
  expect(["answer", "players", "manage"].map((right) => can(helper, "survival", right as "answer"))).toEqual([true, false, false]);
  expect(can(helper, "constructor", "answer")).toBe(false);
  expect(roleOn(helper.servers, "__proto__")).toBeNull();
  expect(can(helper, undefined, "answer")).toBe(false);
  expect(can({ ...helper, admin: true }, undefined, "manage")).toBe(true);
  expect(can(null, "survival", "answer")).toBe(false);
});
