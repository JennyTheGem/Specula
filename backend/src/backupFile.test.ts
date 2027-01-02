import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { packServer, withoutSecrets } from "./backupFile.ts";
import { MAX_FILE, serverFiles } from "./serverFiles.ts";
import { testFolder } from "./testParts.ts";

const linux = process.platform === "linux";
// Not the tar of Git on Windows: it takes C: for another computer.
const TAR = process.platform === "win32" ? join(process.env.SystemRoot!, "System32", "tar.exe") : "tar";

/** A server with a folder, and what comes out when it is packed and unpacked with the tar of this computer. */
function fresh() {
  const data = testFolder();
  const top = join(data, "servers", "survival");
  mkdirSync(top, { recursive: true });
  const put = (path: string, content: string | Buffer = "x") => {
    mkdirSync(join(top, path, ".."), { recursive: true });
    writeFileSync(join(top, path), content);
  };
  const file = join(data, "out.tar.gz");
  const files = serverFiles(data, "survival");
  const pack = async (how?: Parameters<typeof packServer>[2]) => {
    const handle = await open(file, "w");
    try {
      return await packServer(files, handle, how);
    } finally {
      await handle.close();
    }
  };
  const out = join(data, "out");
  const unpack = () => {
    mkdirSync(out);
    execFileSync(TAR, ["-xzf", "out.tar.gz", "-C", "out"], { cwd: data });
    return readdirSync(out, { recursive: true, encoding: "utf8" }).map((path) => path.replaceAll("\\", "/")).sort();
  };
  return { data, top, out, file, files, put, pack, unpack, read: (path: string) => readFileSync(join(out, path)) };
}

test("every file comes out as it was, also long paths, umlauts, empty folders and sizes around a block", async () => {
  const { top, out, put, pack, unpack } = fresh();
  const long = `mods/${"l".repeat(60)}/${"o".repeat(60)}.jar`;
  // The tar of Windows knows only the letters of its own language.
  const files = { "eula.txt": "eula=true", [long]: "jar", [linux ? "world/Gr\u00fc\u00dfe \u65e5\u672c.txt" : "world/Gr\u00fc\u00dfe.txt"]: "hi", "world/empty": "", "world/block": "b".repeat(512), "world/more": "b".repeat(513), "world/region/r.0.0.mca": Buffer.alloc(700_000, "abc\0") };
  for (const [path, content] of Object.entries(files)) put(path, content);
  mkdirSync(join(top, "world", "nothing in here"));
  expect(await pack()).toBe(0);
  const found = unpack();
  expect(found).toEqual(readdirSync(top, { recursive: true, encoding: "utf8" }).map((path) => path.replaceAll("\\", "/")).sort());
  for (const [path, content] of Object.entries(files)) expect(readFileSync(join(out, path)).equals(Buffer.from(content as string)), path).toBe(true);
  expect(Math.abs(statSync(join(out, "eula.txt")).mtimeMs - statSync(join(top, "eula.txt")).mtimeMs)).toBeLessThan(2000);
});

test("logs, what the image keeps the password in, and map pictures are left out, only from their own place", async () => {
  const { top, put, pack, unpack, read } = fresh();
  for (const path of ["logs/latest.log", "crash-reports/a.txt", ".rcon-cli.env", ".rcon-cli.yaml", "bluemap/web/maps/world/tiles/0/a.prbm.gz", "bluemap/web/index.html", "world/logs/kept.txt", "mods/.rcon-cli.env"]) put(path);
  put("server.properties", "motd=Hi\nrcon.password=<5ecret\nlevel-seed=7\n");
  symlinkSync(join(top, "world"), join(top, "away"), "junction");
  expect(await pack()).toBe(1);
  expect(unpack()).toEqual(["bluemap", "bluemap/web", "bluemap/web/index.html", "mods", "mods/.rcon-cli.env", "server.properties", "world", "world/logs", "world/logs/kept.txt"]);
  expect(read("server.properties").toString()).toBe("motd=Hi\nlevel-seed=7\n");
});

test("no line with a password or secret stays, however it is written", () => {
  const kept = (text: string) => withoutSecrets(text);
  expect(kept("a=1\r\nrcon.password=<x\r\nb=2")).toBe("a=1\r\nb=2");
  for (const line of ["rcon.password=<x", "RCON.PASSWORD : x", "management-server-secret=<x", "management-server-tls-keystore-password x", "#rcon.password=<old", "rcon.pass\\u0077ord=x", "rcon.pa\\ssword=x", "rcon.password=<\\\n  x", "rcon.pass\\\r\n   word=\\\n\\\nx", "rcon.password=<a\\\\\\\nx"])
    expect([line, kept(`a=1\n${line}\nb=2\n`)]).toEqual([line, "a=1\nb=2\n"]);
  // Two backslashes are one letter, so the next line is its own.
  expect(kept("motd=a\\\\\nrcon.password=<x\nb=\\u00e4\\\n  c\n")).toBe("motd=a\\\\\nb=\\u00e4\\\n  c\n");
  expect(kept("")).toBe("");
  const before = performance.now();
  kept("\\\n".repeat(MAX_FILE / 2));
  kept("\\".repeat(MAX_FILE));
  expect(performance.now() - before).toBeLessThan(3000);
});

test("a server.properties that is too large is left out and counted", async () => {
  const { put, pack, unpack } = fresh();
  put("server.properties", `rcon.password=<x\n${"#".repeat(MAX_FILE)}`);
  put("a");
  expect(await pack()).toBe(1);
  expect(unpack()).toEqual(["a"]);
});

test("a file that grows or shrinks meanwhile keeps the length it was counted with", async () => {
  const { top, files, put, pack, unpack, read } = fresh();
  put("a", "a".repeat(1000));
  put("b", "b".repeat(300_000));
  put("c", "c");
  // After the size of each was read, before its first byte is.
  const walk = files.walkStopped;
  files.walkStopped = (each, how) =>
    walk((file) => {
      if (String(file.names[0]) === "a") appendFileSync(join(top, "a"), "MORE".repeat(500));
      if (String(file.names[0]) === "b") truncateSync(join(top, "b"), 10);
      return each(file);
    }, how);
  expect(await pack()).toBe(0);
  expect(unpack()).toEqual(["a", "b", "c"]);
  expect(read("a").toString()).toBe("a".repeat(1000));
  expect(read("b").equals(Buffer.concat([Buffer.from("b".repeat(10)), Buffer.alloc(299_990)]))).toBe(true);
});

test("it stops when the files have more bytes than were counted, and when it is told to", async () => {
  const { file, put, pack } = fresh();
  put("a", "a".repeat(1000));
  put("b", "b".repeat(1000));
  await expect(pack({ most: 1999 })).rejects.toThrow("larger than it was");
  expect(await pack({ most: 2000 })).toBe(0);
  const stop = new AbortController();
  stop.abort(new Error("enough"));
  await expect(pack({ signal: stop.signal })).rejects.toThrow("enough");
  // In the middle of one large file.
  put("c", randomBytes(20 * 2 ** 20));
  const later = new AbortController();
  const ask = later.signal.throwIfAborted.bind(later.signal);
  let asked = 0;
  later.signal.throwIfAborted = () => {
    if (++asked === 20) later.abort(new Error("enough"));
    ask();
  };
  await expect(pack({ signal: later.signal })).rejects.toThrow("enough");
  expect(statSync(file).size).toBeLessThan(6 * 2 ** 20);
});

(linux ? test : test.skip)("pipes, links and what nobody may read are left out and counted, names can be any bytes", async () => {
  const { data, top, put, pack } = fresh();
  put("a");
  chmodSync(join(top, "a"), 0o4755);
  put("closed");
  chmodSync(join(top, "closed"), 0);
  symlinkSync("/etc/passwd", join(top, "link"));
  execFileSync("mkfifo", [join(top, "pipe")]);
  writeFileSync(Buffer.concat([Buffer.from(`${top}/`), Buffer.from([0xff, 0xfe])]), "odd");
  expect(await pack()).toBe(process.getuid?.() === 0 ? 2 : 3);
  // Nothing runs as its owner once it is unpacked.
  expect(execFileSync("tar", ["-tvzf", "out.tar.gz", "a"], { cwd: data, encoding: "utf8" })).toMatch(/^-rwxr-xr-x /);
  mkdirSync(join(data, "out"));
  execFileSync("tar", ["-xzf", "out.tar.gz", "-C", "out"], { cwd: data, stdio: ["ignore", "ignore", "inherit"] });
  expect(readdirSync(join(data, "out"), { encoding: "latin1" }).sort()).toEqual(["a", ...(process.getuid?.() === 0 ? ["closed"] : []), "\xff\xfe"]);
  expect(existsSync(join(data, "out", "link"))).toBe(false);
});
