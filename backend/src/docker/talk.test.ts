import { pipeline } from "node:stream/promises";
import { Readable, Writable } from "node:stream";
import { expect, onTestFinished, test } from "vitest";
import { unframe } from "./frames.ts";
import { DockerProblem, openDocker } from "./talk.ts";
import { fakeDocker, frame, testSocket, type Answer } from "./testDocker.ts";

const SECRET = "hunter2";
async function open(answer: Answer, limits?: Parameters<typeof openDocker>[1]) {
  const fake = await fakeDocker(answer);
  onTestFinished(fake.close);
  return { fake, docker: openDocker(fake.path, limits) };
}
/** What went wrong. The text that Docker sent is never in it. */
async function wrong(work: Promise<unknown>) {
  const error = await work.then(
    () => null,
    (error: unknown) => error,
  );
  expect(error).toBeInstanceOf(DockerProblem);
  expect(`${(error as Error).stack}${JSON.stringify(error)}`).not.toContain(SECRET);
  const { problem, status, message } = error as DockerProblem;
  return { problem, status, message };
}

test("nobody is there", async () => {
  const { path, remove } = testSocket();
  onTestFinished(remove);
  expect(await wrong(openDocker(path).ask("look", "GET", "/x"))).toEqual({ problem: "docker", status: null, message: "look: Docker does not answer" });
});

test("it dies in the middle, answers rubbish, nothing, too much or too late", async () => {
  const { docker } = await open(({ path }, res) => {
    if (path === "/dies") {
      res.writeHead(200, { "content-length": "1000" });
      res.write(`{"Env":["PASSWORD=${SECRET}"`, () => res.destroy());
    } else if (path === "/late") res.writeHead(200).write("{");
    else if (path === "/huge") {
      res.on("error", () => {});
      const more = () => {
        while (!res.destroyed && res.write("[".repeat(65536)));
        if (!res.destroyed) res.once("drain", more);
      };
      more();
    } else return [200, path === "/empty" ? undefined : `{"Env": PASSWORD=${SECRET}`];
  });
  const get = (path: string, longest?: number) => wrong(docker.ask("look", "GET", path, { longest }));
  expect(await get("/dies")).toEqual({ problem: "docker", status: null, message: "look: Docker's answer broke off" });
  expect(await get("/late", 200)).toEqual({ problem: "docker", status: null, message: "look: Docker's answer broke off" });
  expect(await get("/huge")).toEqual({ problem: "failed", status: null, message: "look: Docker's answer is too big" });
  expect(await get("/rubbish")).toEqual({ problem: "failed", status: null, message: "look: Docker's answer makes no sense" });
  expect(await wrong(docker.find("look", "/empty"))).toEqual({ problem: "failed", status: null, message: "look: Docker's answer is empty" });
});

test("one that never begins, or only changes the protocol, does not hold a call for good", async () => {
  const { docker } = await open(({ path }, res) => (path === "/upgrade" && res.socket!.write("HTTP/1.1 101 x\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n"), undefined), { normal: 200 });
  const silent = { problem: "docker", status: null, message: "look: Docker does not answer" };
  expect(await wrong(docker.ask("look", "GET", "/never"))).toEqual(silent);
  expect(await wrong(docker.stream("look", "/never"))).toEqual(silent);
  expect(await wrong(docker.ask("look", "GET", "/upgrade", { longest: 60_000 }))).toEqual(silent);
});

test("an error is told in our words, never in Docker's", async () => {
  const said: [string, string, RegExp][] = [
    ["driver failed programming external connectivity: Bind for 0.0.0.0:25565 failed: port is already allocated", "port", /has the port/],
    ["failed to bind host port for 0.0.0.0:25565: address already in use", "port", /has the port/],
    ["cannot access path /var/lib/docker/volumes/a_data/_data/servers/a: lstat a: no such file or directory", "folder", /folder/],
    ["path concatenation escapes the base directory, base: /var/lib/docker/volumes/a_data/_data, subpath: servers/a", "folder", /link/],
    ['error during container init: error mounting "/var/lib/docker/tmp/safe-mount1" to rootfs at "/data": not a directory', "folder", /a file/],
    ["write /var/lib/docker/tmp: no space left on device", "failed", /disk is full/],
    ["all predefined address pools have been fully subnetted", "failed", /no address range/],
    ["range of CPUs is from 0.01 to 4.00, as there are only 4 CPUs available", "failed", /fewer cores/],
    ["client version 1.45 is too new. Maximum supported API version is 1.43", "old", /older than Docker 26/],
    ["anything", "failed", /its own log says why/],
  ];
  const { docker } = await open(({ query }) => [500, { message: `${said[Number(query.get("n"))][0]} PASSWORD=${SECRET}` }]);
  for (const [n, [, problem, message]] of said.entries()) expect(await wrong(docker.ask("start", "POST", `/x?n=${n}`))).toEqual({ problem, status: 500, message: expect.stringMatching(message) });
});

test("a pull reads to the end, and says in our words what went wrong", async () => {
  let say = "";
  const { fake, docker } = await open((_, res) => {
    for (let n = 0; n < 2000; n++) res.write(`{"status":"Downloading","id":"${n}"}\n`);
    res.end(say);
  });
  expect(await docker.pull("itzg/minecraft-server", "sha256:ab", 5000)).toBeNull();
  say = '{"errorDetail":{"message":"toomanyrequests: hunter2"}}';
  expect(await docker.pull("itzg/minecraft-server", "sha256:ab", 5000)).toBe("the registry allows no more downloads for now");
  expect(fake.asked[0]).toMatchObject({ method: "POST", path: "/images/create", body: undefined });
  expect([...fake.asked[0].query]).toEqual([["fromImage", "itzg/minecraft-server"], ["tag", "sha256:ab"]]);
});

test("a pull that never ends has a limit", async () => {
  const { docker } = await open((_, res) => void res.writeHead(200).write('{"status":"Downloading"}\n'));
  expect(await docker.pull("itzg/minecraft-server", "sha256:ab", 200)).toBe("the download broke off or took too long");
});

async function apart(chunks: Buffer[]) {
  const got: Buffer[] = [];
  const sink = new Writable({ write: (part: Buffer, _, done) => (got.push(part), done()) });
  const failed = await pipeline(Readable.from(chunks), unframe(), sink).then(
    () => false,
    () => true,
  );
  return { text: Buffer.concat(got).toString(), failed };
}

test("the frames of a log come apart, however they are cut", async () => {
  const whole = Buffer.concat([frame("one\n"), frame("two \u{1f600}\n", { stream: 2 }), frame(""), frame("x".repeat(16_384)), frame("end")]);
  const text = `one\ntwo \u{1f600}\n${"x".repeat(16_384)}end`;
  for (const size of [1, 7, 8, 9, 13, 4096, whole.length]) {
    const chunks = [];
    for (let at = 0; at < whole.length; at += size) chunks.push(whole.subarray(at, at + size));
    expect(await apart(chunks), `${size}`).toEqual({ text, failed: false });
  }
});

test("a frame that lies about its length or its kind ends the log", async () => {
  expect(await apart([frame("good\n"), frame("bad", { length: 2 ** 32 - 1 }), Buffer.from("more")])).toEqual({ text: "good\n", failed: true });
  expect(await apart([frame("good\n"), frame("an error of Docker", { stream: 3 })])).toEqual({ text: "good\n", failed: true });
  expect(await apart([Buffer.from("no frame at all")])).toEqual({ text: "", failed: true });
});
