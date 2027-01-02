import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";
import { readSettings } from "./settings.ts";
import { listen } from "./socket.ts";
import { fakeDocker, testSocket } from "./testDocker.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SHARED = resolve(HERE, "../../../shared");
const MAIN = resolve(HERE, "main.ts");
const linux = process.platform !== "win32";
const pipe = (name: string) => (linux ? `/run/specula/${name}` : `\\\\.\\pipe\\${name}`);
const GOOD = { PROJECT: "specula", SERVER_PORTS: "25565-25599", TZ: "Europe/Berlin", HELPER_SOCKET: pipe("helper"), DOCKER_SOCKET: pipe("docker") };

test("it loads only node:, its own folder and shared/", () => {
  const seen = new Set<string>();
  const follow = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    // Whatever stands behind from, import or require has to be a plain text, or nobody could follow it.
    expect(text, file).not.toMatch(/\brequire\b|createRequire|\bimport\s*\((?!\s*")|process\.(binding|dlopen)/);
    for (const [, name] of text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)) {
      if (name.startsWith("node:")) continue;
      const next = resolve(dirname(file), name);
      const inside = [HERE, SHARED].some((folder) => next.startsWith(folder + sep));
      expect(name.startsWith(".") && inside, `${relative(HERE, file)} loads ${name}`).toBe(true);
      follow(next);
    }
  };
  follow(MAIN);
  const names = [...seen].map((file) => relative(HERE, file).replaceAll(sep, "/"));
  for (const name of ["helper.ts", "talk.ts", "template.ts", "../../../shared/minecraftVersions.ts"]) expect(names).toContain(name);
  expect(names.some((name) => /test/i.test(name))).toBe(false);
});

test("the settings: one plain sentence for each wrong one", () => {
  expect(readSettings(GOOD)).toEqual({ project: "specula", ports: { from: 25565, to: 25599 }, timeZone: "Europe/Berlin", socket: pipe("helper"), dockerSocket: pipe("docker") });
  expect(readSettings({ ...GOOD, TZ: "", DOCKER_SOCKET: " " })).toMatchObject({ timeZone: "UTC", dockerSocket: linux ? "/var/run/docker.sock" : "\\\\.\\pipe\\docker_engine" });
  const bad: Record<string, string[]> = {
    PROJECT: ["", "Specula", "a/b", "-a", "a b", "a".repeat(41), "a\nb"],
    SERVER_PORTS: ["", "25565", "25599-25565", "80-90", "25565-70000", "25565-25599-1", "a-b"],
    TZ: ["Mars/Base", "../../etc/passwd", "UTC\nEULA=FALSE", "Europe/Berlin A=1"],
    HELPER_SOCKET: ["", "helper.sock", "http://127.0.0.1", ...(linux ? [`/${"a".repeat(107)}`] : ["\\\\.\\mailslot\\a"])],
    DOCKER_SOCKET: ["docker.sock", "tcp://127.0.0.1:2375"],
  };
  for (const [name, values] of Object.entries(bad)) {
    for (const value of values) expect(() => readSettings({ ...GOOD, [name]: value }), `${name} ${value}`).toThrow(new RegExp(`^${name} has to be [^\\n]+\\.$`));
  }
});

/** The real process. */
function run(env: Record<string, string>) {
  // Only what it needs, so a test sees when it reads more.
  const child = spawn(process.execPath, [MAIN], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => (output += text));
  const ended = new Promise<number | null>((done) => child.once("close", done));
  onTestFinished(async () => {
    child.kill();
    await ended;
  });
  return { child, ended, output: () => output };
}
const ask = (socketPath: string, name: string) =>
  new Promise<string>((done, failed) => {
    const req = request({ socketPath, method: "POST", path: `/${name}`, agent: false }, async (res) => {
      let text = "";
      for await (const part of res) text += part;
      done(text);
    }).on("error", failed);
    req.end("{}");
  });
/** On Linux it starts only with the backend's group. */
const mayStart = !linux || process.getegid!() === 10001;

test.runIf(mayStart)("the real process answers, says once that Docker is too old, and goes on when Docker is away", async () => {
  const fake = await fakeDocker(({ path }) => [200, path === "/version" ? { Version: "27.5.1" } : []]);
  onTestFinished(fake.close);
  const socket = testSocket();
  onTestFinished(socket.remove);
  const { child, ended, output } = run({ ...GOOD, HELPER_SOCKET: socket.path, DOCKER_SOCKET: fake.path });
  await expect.poll(output, { timeout: 15_000 }).toMatch(/ready for specula\n.*27\.5\.1 is older than 28\.0\.0/);
  expect(JSON.parse(await ask(socket.path, "list"))).toEqual({ servers: [], docker: { version: "27.5.1", old: true }, images: [8, 17, 21, 25] });
  await fake.close().catch(() => {});
  expect(JSON.parse(await ask(socket.path, "list"))).toEqual({ problem: "docker" });
  expect(output().match(/older than/g)).toHaveLength(1);
  // Killed, it leaves its socket behind, and the next one starts all the same.
  child.kill("SIGKILL");
  await ended;
  const next = run({ ...GOOD, HELPER_SOCKET: socket.path, DOCKER_SOCKET: fake.path });
  await expect.poll(next.output, { timeout: 15_000 }).toMatch(/ready for specula\n.*Docker does not answer/);
}, 40_000);

test("a wrong setting ends the start with its sentence and nothing else", async () => {
  const { ended, output } = run({ ...GOOD, PROJECT: "" });
  expect(await ended).toBe(1);
  expect(output()).toMatch(/^PROJECT has to be [^\n]+\.\n$/);
});

test.runIf(linux && !mayStart)("a helper without the backend's group ends with a sentence", async () => {
  const socket = testSocket();
  onTestFinished(socket.remove);
  const { ended, output } = run({ ...GOOD, HELPER_SOCKET: socket.path });
  expect(await ended).toBe(1);
  expect(output()).toContain("has to run with the group 10001");
  expect(existsSync(socket.path)).toBe(false);
});

test.runIf(linux)("the socket is for its user and the backend's group from the start, and only one helper has it", async () => {
  const socket = testSocket();
  onTestFinished(socket.remove);
  const group = process.getegid!();
  const open = async () => {
    const server = createServer();
    onTestFinished(() => void server.close());
    // What the rights are in the moment it is there, before anyone could change them.
    const seen = new Promise<number>((resolve) => server.prependOnceListener("listening", () => resolve(statSync(socket.path).mode & 0o777)));
    await listen(server, socket.path, group);
    return seen;
  };
  writeFileSync(socket.path, "keep");
  await expect(open()).rejects.toThrow("something else than a socket");
  expect(readFileSync(socket.path, "utf8")).toBe("keep");
  unlinkSync(socket.path);
  await expect(listen(createServer(), socket.path, group + 1)).rejects.toThrow(`has to run with the group ${group + 1}`);
  expect(existsSync(socket.path)).toBe(false);
  const before = process.umask();
  expect(await open()).toBe(0o660);
  expect(process.umask()).toBe(before);
  const { mode, gid } = statSync(socket.path);
  expect([mode & 0o777, gid]).toEqual([0o660, group]);
  await expect(open()).rejects.toThrow("Another Docker helper listens");
});
