import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const workflow = readFileSync(new URL("../.github/workflows/check.yml", import.meta.url), "utf8");

test("GitHub runs every part of the tests, and the other checks once, on both systems", () => {
  const jobs = [...workflow.matchAll(/^ +- \{ os: (\w+)-latest, part: (\d+)\/(\d+)(, checks: true)? \}\r?$/gm)];
  expect([...new Set(jobs.map(([, os]) => os))].toSorted()).toEqual(["ubuntu", "windows"]);
  for (const os of ["ubuntu", "windows"]) {
    const own = jobs.filter((job) => job[1] === os);
    expect(own.map(([, , part, of]) => `${part}/${of}`), os).toEqual(own.map((_, i) => `${i + 1}/${own.length}`));
    expect(own.filter((job) => job[4]), os).toHaveLength(1);
  }
});
