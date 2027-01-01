import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";

import { checkFile, checkMessage, checkRepo, checkText, readTerms } from "./check-public.mjs";

const ids = (text, terms) => checkText(text, "a.md", terms).map((p) => p.id);
// Put together here, so this file passes the check itself.
const at = "@";
const drive = "E:" + "/Work/x";

test("finds what must not go public", () => {
  expect(ids(`see ${drive}`)).toEqual(["drive-path"]);
  expect(ids(["", "home", "someone"].join("/"))).toEqual(["home-path"]);
  expect(ids(`mail me${at}mail.com or me${at}a.b.org`)).toEqual(["email"]);
  expect(ids(["runs on 10", "1", "2", "3:8080"].join("."))).toEqual(["ip"]);
  // A version of NeoForge, and only in the table.
  const four = [26, 1, 2, 130].join(".");
  const inFile = (file, line) => checkText(line, file).map((p) => p.id);
  const line = `"26.1.2": { loader: "${four}", installer`;
  expect([inFile("shared/minecraftVersions.ts", line), inFile("shared/minecraftVersions.ts", `host: "${four}"`), inFile("shared/minecraftVersions.ts", `${line} "${four}"`), inFile("frontend/src/a.ts", line)]).toEqual([[], ["ip"], ["ip"], ["ip"]]);
  expect(ids(["M".repeat(26), "G".repeat(6), "x".repeat(38)].join("."))).toEqual(["secret"]);
  expect(ids("about Secret Thing", ["secret thing"])).toEqual(["private-term"]);
  expect(ids("by andré_x", ["andré"])).toEqual(["private-term"]);
  for (const path of ["e/Work/x", "mnt/c/work/x"]) expect([path, ids(`cd /${path}`)]).toEqual([path, ["drive-path"]]);
  expect(ids(["", "root", "specula"].join("/"))).toEqual(["home-path"]);
  expect(ids("\\".repeat(2) + ["box", "share"].join("\\"))).toEqual(["share-path"]);
  for (const name of ["ENCRYPTION_KEY", "RCON_PASSWORD", "SESSION_SECRET"]) expect(ids(`${name}${"="}hunter2\n  ${name}${":"} "hunter2"`)).toEqual(["secret", "secret"]);
  for (const name of [`"RCON_PASSWORD"${":"} `, `rcon.password${"="}`, `management-server-secret${"="}`]) expect([name, ids(`${name}hunter2`)]).toEqual([name, ["secret"]]);
  expect(ids("\\".repeat(4) + ["box", "share"].join("\\".repeat(2)))).toEqual(["share-path"]);
  for (const key of [`xoxb${"-"}1234567890-abc`, `AIza${"x".repeat(35)}`]) expect([key, ids(key)]).toEqual([key, ["secret"]]);
  for (const address of [["2a01", "4f8", "", "1"], ["fd00", "", "1"], ["2a01", 1, 2, 3, 4, 5, 6, 7]]) for (const text of [`[${address.join(":")}]:25565`, `${address.join(":")}: refused`]) expect([text, ids(text)]).toEqual([text, ["ip"]]);
});

test("lets normal text through", () => {
  expect(ids(`http://localhost:5700, name${at}example.org, survival.example.org, 127.0.0.1:8080, 0.0.0.0`)).toEqual([]);
  expect(ids("[2001:db8::1]:25565, ::1, a::before, at 2026:12:27, 12:30:45, DISCORD_TOKEN= \nRCON_PASSWORD=${RCON_PASSWORD}\nconst SESSION_KEY = \"name\";\n.replace(/a/g, x), /api/x/y, \\\\w\\\\b")).toEqual([]);
});

test("reads UTF-16 and text with a stray zero, and finds tokens in binary files", () => {
  const text = `Mail me${at}mail.com about the hush thing`;
  const found = (buf) => checkFile(buf, "a", ["hush"]).map((p) => p.id);
  const wide = Buffer.from(text, "utf16le");
  for (const buf of [wide, Buffer.from(`\ufeff${text}`, "utf16le"), Buffer.from(`\ufeff${text}`, "utf16le").swap16(), Buffer.from(wide).swap16(), Buffer.from(`\0${text}`)]) expect(found(buf)).toEqual(["email", "private-term"]);
  const noise = Buffer.from(Array.from({ length: 4000 }, (_, i) => (i * 37) % 256));
  expect(found(Buffer.concat([noise, Buffer.from(` ${text} ghp_${"x".repeat(36)} `)]))).toEqual(["secret", "private-term"]);
  expect(found(Buffer.concat([noise, Buffer.from([0xe9]), Buffer.from("hush"), Buffer.from([0xe9])]))).toEqual(["private-term"]);
  // What PowerShell 5 adds to a UTF-8 file.
  expect(found(Buffer.concat([Buffer.from("fine\n".repeat(2000)), wide]))).toEqual(["email", "private-term"]);
  expect(found(Buffer.from([0]))).toEqual([]);
});

test("a message is checked without the diff the editor shows below it", () => {
  const cut = `# ${"-".repeat(24)} >8 ${"-".repeat(24)}`;
  expect(checkMessage(`fix: ${drive}\n${cut}\n${drive}`, []).map((p) => `${p.file}:${p.line} ${p.id}`)).toEqual(["commit message:1 drive-path"]);
});

test("a worktree uses the private terms of the main checkout, and nothing private gets committed or pushed", () => {
  const home = mkdtempSync(join(tmpdir(), "check-hooks-"));
  const [main, lane, remote] = ["main", "lane", "remote"].map((name) => join(home, name));
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", stdio: "pipe" });
  const says = (cwd, ...args) => {
    try {
      git(cwd, ...args);
      return "went through";
    } catch (error) {
      return [...new Set(`${error.stdout}${error.stderr}`.match(/private-term|drive-path|is missing|must stay out of git/g))].join(" ");
    }
  };
  const write = (dir, name, text) => {
    writeFileSync(join(dir, name), text);
    git(dir, "add", name);
  };
  try {
    git(home, "init", "--bare", "remote");
    git(home, "init", "-b", "main", "main");
    cpSync(import.meta.dirname, join(main, "scripts"), { recursive: true, filter: (from) => !from.endsWith(".test.mjs") });
    write(main, "package.json", '{"type":"module"}');
    write(main, ".gitignore", "*.local\n");
    git(main, "add", ".");
    git(main, "commit", "-m", "first");
    git(main, "remote", "add", "origin", remote);
    git(main, "push", "origin", "main");
    const hook = join(main, ".git", "hooks", "pre-commit");
    writeFileSync(hook, "#!/bin/sh\necho mine\nexit 0\n");
    for (let i = 0; i < 2; i++) execFileSync(process.execPath, ["scripts/hooks.mjs"], { cwd: main });
    expect(readFileSync(hook, "utf8")).toBe("#!/bin/sh\nnode scripts/check-public.mjs || exit 1\necho mine\nexit 0\n");
    git(main, "worktree", "add", "--detach", lane);

    write(lane, "a.md", "about hush");
    expect(() => readTerms(lane, {})).toThrow("is missing");
    expect(readTerms(lane, { GITHUB_ACTIONS: "true" })).toEqual([]);
    writeFileSync(join(main, "internal-terms.local"), "hush\n");
    expect(says(lane, "commit", "-m", "fine")).toBe("private-term");
    expect(says(lane, "commit", "--no-verify", "-m", "fine")).toBe("went through");
    // Neither of these runs a check.
    git(main, "cherry-pick", git(lane, "rev-parse", "HEAD").trim());
    git(main, "rm", "-q", "a.md");
    expect(says(main, "commit", "-m", `see ${drive}`)).toBe("drive-path");
    expect(says(main, "commit", "-m", "gone again")).toBe("went through");
    // It is still in the history, and in a message.
    expect(says(main, "push", "origin", "main")).toBe("private-term");
    git(main, "reset", "-q", "--hard", "origin/main");
    git(main, "commit", "--allow-empty", "--no-verify", "-m", "about hush");
    expect(says(main, "push", "origin", "main")).toBe("private-term");
    git(main, "commit", "--amend", "--allow-empty", "--no-verify", "-m", "fine");
    expect(says(main, "push", "origin", "main")).toBe("went through");
    // Names go out too: of files whose content is there already, of branches and of people.
    git(main, "mv", "package.json", "hush.json");
    git(main, "commit", "--no-verify", "-m", "moved");
    expect(says(main, "push", "origin", "main")).toBe("private-term");
    git(main, "reset", "-q", "--hard", "origin/main");
    cpSync(join(main, "package.json"), join(main, ".env"));
    git(main, "add", "-f", ".env");
    git(main, "commit", "--no-verify", "-m", "copied");
    expect(says(main, "push", "origin", "main")).toBe("must stay out of git");
    git(main, "reset", "-q", "--hard", "origin/main");
    expect(says(main, "push", "origin", "main:refs/heads/hush")).toBe("private-term");
    git(main, "commit", "--allow-empty", "--author=hush <test>", "-m", "fine");
    expect(says(main, "push", "origin", "main")).toBe("private-term");
    // What another remote has can still be new to this one.
    git(home, "init", "--bare", "backup");
    git(main, "remote", "add", "backup", join(home, "backup"));
    git(main, "push", "--no-verify", "backup", "main");
    expect(says(main, "push", "origin", "main")).toBe("private-term");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
// Some 70 processes one after the other: a minute or more on a busy computer.
}, 600_000);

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

test("checks also when it is run through a link to its folder", () => {
  const home = mkdtempSync(join(tmpdir(), "check-public-"));
  try {
    symlinkSync(import.meta.dirname, join(home, "linked"), "junction");
    writeFileSync(join(home, "message"), `docs: see ${drive}`);
    const { status, stdout } = spawnSync(process.execPath, [join(home, "linked", "check-public.mjs"), "--message", join(home, "message")], { encoding: "utf8" });
    expect([status, stdout]).toEqual([1, expect.stringContaining("drive-path")]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
