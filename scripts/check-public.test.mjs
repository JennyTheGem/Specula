import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

import { checkRepo, checkText } from "./check-public.mjs";

const ids = (text, terms) => checkText(text, "a.md", terms).map((p) => p.id);
// Put together here, so this file passes the check itself.
const at = "@";
const drive = "E:" + "/Work/x";

test("finds what must not go public", () => {
  expect(ids(`see ${drive}`)).toEqual(["drive-path"]);
  expect(ids(["", "home", "someone"].join("/"))).toEqual(["home-path"]);
  expect(ids(`mail me${at}mail.com or me${at}a.b.org`)).toEqual(["email"]);
  expect(ids(["runs on 10", "1", "2", "3:8080"].join("."))).toEqual(["ip"]);
  expect(ids(["M".repeat(26), "G".repeat(6), "x".repeat(38)].join("."))).toEqual(["secret"]);
  expect(ids("about Secret Thing", ["secret thing"])).toEqual(["private-term"]);
  expect(ids("by andré_x", ["andré"])).toEqual(["private-term"]);
});

test("lets normal text through", () => {
  expect(ids(`http://localhost:5700, name${at}example.org, survival.example.org, 127.0.0.1:8080, 0.0.0.0`)).toEqual([]);
});

test("checks the staged version too, file names, and private files added by force", () => {
  const root = mkdtempSync(join(tmpdir(), "check-public-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  try {
    git("init");
    for (const name of ["cleaned.md", "deleted.md"]) writeFileSync(join(root, name), drive);
    writeFileSync(join(root, ".env.production"), "");
    writeFileSync(join(root, "hush.md"), "");
    git("add", "-f", ".");
    writeFileSync(join(root, "cleaned.md"), "fine");
    rmSync(join(root, "deleted.md"));
    expect(checkRepo(root, ["hush"]).map((p) => `${p.file} ${p.id}`).sort()).toEqual([".env.production private-file", "cleaned.md drive-path", "deleted.md drive-path", "hush.md private-term"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
