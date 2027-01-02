import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

/** What is wrong with the packages of a lock file. Our own workspaces, which it names itself, come from no address. */
function problems({ packages }) {
  const own = new Set(["", ...(packages[""].workspaces ?? [])]);
  return Object.entries(packages).flatMap(([path, entry]) => {
    if (own.has(entry.link ? entry.resolved : path)) return [];
    const name = entry.name ?? path.split("node_modules/").at(-1);
    return [
      !entry.resolved?.startsWith("https://registry.npmjs.org/") && `${path}: not from registry.npmjs.org`,
      !entry.integrity?.startsWith("sha512-") && `${path}: no hash`,
      entry.hasInstallScript && name !== "fsevents" && `${path}: has an install script`,
    ].filter(Boolean);
  });
}

const good = { resolved: "https://registry.npmjs.org/a/-/a-1.0.0.tgz", integrity: "sha512-AAAA" };
const lock = (entry, path = "node_modules/a") => ({ packages: { "": { workspaces: ["bot"] }, bot: {}, "node_modules/@specula/bot": { resolved: "bot", link: true }, [path]: entry } });

test("every package in package-lock.json comes from npm, has a hash and runs nothing at install", () => {
  const real = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8"));
  expect(Object.keys(real.packages).length).toBeGreaterThan(100);
  expect(problems(real)).toEqual([]);
});

test.each([
  ["another address", { ...good, resolved: "https://registry.npmjs.org.example.org/a/-/a-1.0.0.tgz" }, "not from registry.npmjs.org"],
  ["a git address", { ...good, resolved: "git+ssh://git@example.org/a/a.git#0123abc" }, "not from registry.npmjs.org"],
  ["no address", { integrity: good.integrity }, "not from registry.npmjs.org"],
  ["no hash", { resolved: good.resolved }, "no hash"],
  ["an install script", { ...good, hasInstallScript: true }, "has an install script"],
  ["an install script and the name fsevents for another package", { ...good, name: "b", hasInstallScript: true }, "has an install script", "node_modules/fsevents"],
])("a package with %s is found, also deep inside", (_, entry, problem, path = "node_modules/a") => {
  for (const at of [path, `bot/node_modules/b/${path}`]) expect(problems(lock(entry, at))).toEqual([`${at}: ${problem}`]);
});

test("a folder that is no workspace of ours is found", () => {
  const { packages } = lock({ resolved: "../a", link: true });
  expect(problems({ packages: { ...packages, "../a": {} } })).toContain("node_modules/a: not from registry.npmjs.org");
});

test("a good package, fsevents and our workspaces are fine", () => {
  expect(problems(lock(good))).toEqual([]);
  expect(problems(lock({ ...good, hasInstallScript: true }, "node_modules/vite/node_modules/fsevents"))).toEqual([]);
});
