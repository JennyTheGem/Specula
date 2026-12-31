import { expect, test } from "vitest";
import { can, isPassword, isRaise, isUserName, managesAny, mayChange, maySave, roleOn } from "./access.ts";
import type { Account } from "./contract.ts";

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
  const all = [null, "helper", "moderator", "admin"] as const;
  expect(all.flatMap((before) => all.map((after) => [before, after, isRaise(before, after)]))).toEqual([
    [null, null, false],
    [null, "helper", true],
    [null, "moderator", true],
    [null, "admin", true],
    ["helper", null, false],
    ["helper", "helper", false],
    ["helper", "moderator", true],
    ["helper", "admin", true],
    ["moderator", null, false],
    ["moderator", "helper", false],
    ["moderator", "moderator", false],
    ["moderator", "admin", true],
    ["admin", null, false],
    ["admin", "helper", false],
    ["admin", "moderator", false],
    ["admin", "admin", false],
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

/** Admin of survival, helper of creative. */
const nora = { id: "2", name: "nora", admin: false, servers: { survival: "admin" as const, creative: "helper" as const }, ownPassword: true };
const adam = { ...nora, admin: true, servers: {} };

test("an admin of a server has every right there, on others only that of the role, and never one for the install", () => {
  const rights = (server: string | undefined, who: typeof nora = nora) => (["answer", "players", "manage"] as const).filter((right) => can(who, server, right));
  expect(rights("survival")).toEqual(["answer", "players", "manage"]);
  expect(rights("creative")).toEqual(["answer"]);
  expect([rights("skyblock"), rights("constructor"), rights(undefined)]).toEqual([[], [], []]);
  // Not even as admin of everything there is, or of a server with an odd id.
  expect(rights(undefined, { ...nora, servers: { survival: "admin", creative: "admin", undefined: "admin", "": "admin" } as never })).toEqual([]);
});

test("whoever manages one server or the install manages any", () => {
  const { creative } = nora.servers;
  expect([nora, adam, { ...nora, servers: { creative } }, { ...nora, servers: { creative: "moderator" as const } }, { ...nora, servers: {} }].map(managesAny)).toEqual([true, true, false, false, false]);
});

test("an admin of a server saves everything but memory and cpu, and one of those refuses all of it", () => {
  const mine = [{}, { general: { name: "Survival" } }, { general: { name: "Survival", type: "Paper" }, backups: { keep: 3 } }, { backups: { memory: 1 } }, { general: undefined }, { general: null }, { general: "memory" }];
  const overall = [{ general: { memory: 8 } }, { general: { cpu: null } }, { general: { name: "Survival", cpu: 2 }, backups: { keep: 3 } }, { general: { memory: undefined } }];
  expect(mine.map((changes) => maySave(nora, "survival", changes))).toEqual(mine.map(() => true));
  expect(overall.map((changes) => maySave(nora, "survival", changes))).toEqual(overall.map(() => false));
  for (const changes of [...mine, ...overall]) expect([maySave(adam, "survival", changes), maySave(nora, "creative", changes), maySave(nora, "skyblock", changes)]).toEqual([true, false, false]);
});

test("an account is changed by those who manage accounts, another owner's only by the main owner, and the main owner's and the own one by nobody", () => {
  const one = (id: string, more: object = {}) => ({ id, name: id, ownPassword: true, admin: false, servers: {}, ...more }) as Account;
  const main = one("main", { admin: true, owner: true });
  const [other, second] = ["other", "second"].map((id) => one(id, { admin: true, coOwner: true }));
  const [admin, colleague] = ["admin", "colleague"].map((id) => one(id, { admin: true }));
  const serverAdmin = one("nora", { servers: { survival: "admin" } });
  const everyone = [main, other, second, admin, colleague, serverAdmin];
  const may = (who: Account) => everyone.filter((account) => mayChange(who, account)).map(({ id }) => id);
  expect(everyone.map(may)).toEqual([["other", "second", "admin", "colleague", "nora"], ["admin", "colleague", "nora"], ["admin", "colleague", "nora"], ["colleague", "nora"], ["admin", "nora"], []]);
  // As an overall admin everywhere else.
  for (const right of ["answer", "players", "manage"] as const) expect([can(other, undefined, right), can(other, "survival", right)]).toEqual([true, true]);
});
