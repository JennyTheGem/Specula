import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { StartError } from "./config.ts";
import { holdBeside, holdDataFolder, openDataFolder } from "./dataFolder.ts";
import { RESERVE, RESERVE_FILE } from "./reserve.ts";

function folder(name = "specula-data-") {
  const top = realpathSync(mkdtempSync(join(tmpdir(), name)));
  onTestFinished(() => {
    chmodSync(top, 0o700);
    rmSync(top, { recursive: true, force: true });
  });
  return top;
}
const onLinux = process.platform !== "win32";
/** Someone who owns nothing of it. */
const user = 54321;

test("worlds, backups and the rest lie beside each other, for nobody else, and nothing of the trial stays", () => {
  const top = join(folder(), "data");
  for (let start = 0; start < 2; start++) openDataFolder(top);
  expect(readdirSync(top).sort()).toEqual(["backups", "faces", "own-backups", "servers"]);
  if (onLinux) for (const each of [top, join(top, "servers"), join(top, "backups"), join(top, "faces"), join(top, "own-backups")]) expect(statSync(each).mode & 0o777).toBe(0o700);
});

test("one that belongs to someone else stops it, also when it could write there, and nothing is changed", () => {
  const top = folder();
  if (onLinux) chmodSync(top, 0o777);
  const { uid, mode } = statSync(top);
  const open = (inDocker: boolean) => () => openDataFolder(top, { user, inDocker });
  expect(open(false)).toThrow(StartError);
  expect(open(false)).toThrow(/^[^\n]+ Repair it with "sudo chown -R 54321:\d+ [^"]+", then start Specula again\.$/);
  expect(open(true)).toThrow(/ Repair it with "docker compose run --rm [^"]* bot chown -R 54321:\d+ [^"]+", then start Specula again\.$/);
  expect([statSync(top).uid, statSync(top).mode, readdirSync(top)]).toEqual([uid, mode, []]);
});

test("a folder with other things in it never gets a command, nor does a mistyped path that hits one", () => {
  const top = folder();
  writeFileSync(join(top, "holiday.jpg"), "");
  for (const [inDocker, setting] of [[false, "DATA_DIR"], [true, "DATA_FOLDER in .env"]] as const) {
    const open = () => openDataFolder(top, { user, inDocker });
    expect(open).toThrow(` Other files are in it too: see whether ${setting} is the right folder.`);
    expect(open).toThrow(expect.objectContaining({ message: expect.not.stringMatching(/chown|chmod/) }));
  }
  writeFileSync(join(top, "specula.db"), "");
  expect(() => openDataFolder(top, { user })).toThrow(/chown/);
});

test("without a database it still gets the command, when all in it is from Specula", () => {
  const top = folder();
  mkdirSync(join(top, "own-backups"));
  for (const name of ["specula.lock", "specula.db-wal", "specula-kept-2027-01-02-103005.db", ".specula-copy-1-x"]) writeFileSync(join(top, name), "");
  expect(() => openDataFolder(top, { user })).toThrow(/chown/);
  writeFileSync(join(top, "specula-notes.txt"), "");
  expect(() => openDataFolder(top, { user })).toThrow("Other files are in it too");
});

test("the reserve for a full disk is no other thing, also when the database is gone", () => {
  const top = folder();
  for (const name of [RESERVE, RESERVE_FILE]) writeFileSync(join(top, name), "");
  expect(() => openDataFolder(top, { user })).toThrow(/ Repair it with "[^"]*chown [^"]+", then start Specula again\.$/);
});

test("a path with a space or a quote stays one path in the command", () => {
  const top = folder("my 'own' data-");
  expect(() => openDataFolder(top, { user, inDocker: false })).toThrow(` '${top.replaceAll("'", "'\\''")}'", then start`);
});

test("behind a link the command names the folder itself, chown -R does not go into a link", () => {
  const top = folder();
  mkdirSync(join(top, "real"));
  const link = join(top, "link");
  symlinkSync(join(top, "real"), link, "junction");
  expect(() => openDataFolder(link, { user })).toThrow(/[\\/]real'?", then start/);
});

test.skipIf(!onLinux || process.getuid?.() === 0)("one without the right to write stops it, and the command it says gives it back", () => {
  const top = folder("my 'own' data-");
  openDataFolder(top);
  for (const name of ["specula.db", "specula.lock"]) writeFileSync(join(top, name), "");
  for (const [closed, mode] of [[top, 0o500], [top, 0], [join(top, "backups"), 0o500], [join(top, "servers"), 0o500], [join(top, "specula.db"), 0o400], [join(top, "specula.lock"), 0o400]] as const) {
    chmodSync(closed, mode);
    let said = "";
    try {
      openDataFolder(top, { inDocker: false });
    } catch (error) {
      said = (error as Error).message;
    }
    const [, command] = / Repair it with "sudo (chmod [^"]+)", then start Specula again\.$/.exec(said)!;
    expect(said.includes("cannot look into it")).toBe(mode === 0);
    execFileSync("sh", ["-c", command]);
    openDataFolder(top);
  }
});

test("a file in the place of a folder stops it with one sentence", () => {
  const top = folder();
  writeFileSync(join(top, "servers"), "");
  expect(() => openDataFolder(top)).toThrow(/^Specula cannot write into its data folder [^\n]+ \(EEXIST\)\.$/);
  expect(existsSync(join(top, "backups"))).toBe(false);
});

test("a lock that cannot be used is one sentence, and a command makes none", () => {
  const top = folder();
  const lock = join(top, "specula.lock");
  expect([holdBeside(top), existsSync(lock)]).toEqual([null, false]);
  const no = /^Specula cannot use [^\n]+specula\.lock \(\w+\), so nothing was changed\. See whether you may write into that folder\. [^\n]+$/;
  const refused = () => {
    for (const hold of [() => holdDataFolder(top), () => holdDataFolder(top, true), () => holdBeside(top)]) {
      expect(hold).toThrow(StartError);
      expect(hold).toThrow(no);
    }
  };
  mkdirSync(lock);
  refused();
  rmSync(lock, { recursive: true });
  writeFileSync(lock, "no database ".repeat(100));
  refused();
  if (process.getuid?.() === 0) return;
  writeFileSync(lock, "");
  chmodSync(lock, 0o444);
  refused();
  expect(() => openDataFolder(top)).toThrow(/^Specula cannot write into its data folder /);
  chmodSync(lock, 0o600);
});
