import { expect, test } from "vitest";

import { RULE_KEYS, ruleName, ruleRange, ruleTime, ruleValue, UNTIL_RULES } from "./gameRules.ts";

test("the three ranges begin exactly at 1.21.9 and 1.21.11", () => {
  expect(["1.7.10", "1.12.2", "1.21", "1.21.8", "1.21.9", "1.21.10", "1.21.11", "26.4.1"].map(ruleRange)).toEqual(["lines", "lines", "lines", "lines", "rules", "rules", "renamed", "renamed"]);
});

test("only the four are lines, no name is there twice in a range, and each fits into a command", () => {
  for (const range of ["lines", "rules", "renamed"] as const) {
    const names = RULE_KEYS.map((key) => ruleName(key, range));
    expect(RULE_KEYS.filter((_, at) => names[at] === null)).toEqual(range === "lines" ? [...UNTIL_RULES] : []);
    const rules = names.filter((name) => name !== null);
    expect(new Set(rules).size).toBe(rules.length);
    for (const name of rules) expect(name).toMatch(range === "renamed" ? /^[a-z_]+$/ : /^[A-Za-z]+$/);
  }
});

test("fire is a number once it has its new name", () => {
  expect([ruleValue("fireSpread", true, "renamed"), ruleValue("fireSpread", false, "renamed"), ruleValue("fireSpread", false, "rules")]).toEqual(["128", "0", "false"]);
  expect([ruleValue("pvp", false, "renamed"), ruleValue("sleepPercent", 50, "renamed")]).toEqual(["false", "50"]);
});

test("a change counts at once only when the version that runs has the rule", () => {
  expect(ruleTime("pvp", "1.21.8", "1.21.8")).toBe("restart");
  expect(ruleTime("pvp", "1.21.8", "1.21.11")).toBe("restart");
  expect(ruleTime("pvp", "1.21.9", "1.21.11")).toBe("now");
  expect(ruleTime("keepInventory", "1.12.2", "1.12.2")).toBe("now");
  expect(ruleTime("phantoms", "1.12.2", "1.12.2")).toBe("missing");
  expect(ruleTime("phantoms", "1.12.2", "1.16.5")).toBe("restart");
  expect([ruleTime("sleepPercent", "1.16.5", "1.16.5"), ruleTime("sleepPercent", "1.17", "1.17"), ruleTime("weather", "1.10.2", "1.10.2")]).toEqual(["missing", "now", "missing"]);
});
