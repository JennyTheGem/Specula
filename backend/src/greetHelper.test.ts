import { expect, onTestFinished, test } from "vitest";
import { DockerError, openDockerHelper } from "./dockerHelper.ts";
import { createHelper } from "./docker/helper.ts";
import { fakeDocker, testSocket } from "./docker/testDocker.ts";
import { greetHelper } from "./greetHelper.ts";

const fast = { tries: 2, pause: 1 };
const failing = (...problems: ConstructorParameters<typeof DockerError>[0][]) => {
  let asked = 0;
  return { list: () => Promise.reject(new DockerError(problems[Math.min(asked++, problems.length - 1)])), asked: () => asked };
};

test.each([
  ["29.10.1", /^Docker helper: reached, with Docker 29\.10\.1\.$/],
  ["28.0.0", /^Docker helper: reached, with Docker 28\.0\.0\.$/],
  ["27.5.1", /^Docker helper: reached, with Docker 27\.5\.1\. That is older than 28\.0\.0: .+\.$/],
])("the real helper with Docker %s", async (Version, line) => {
  const docker = await fakeDocker(({ path }) => (path === "/version" ? [200, { Version }] : [200, []]));
  const { path: socket, remove } = testSocket();
  const { server } = createHelper({ project: "specula", timeZone: "UTC", ports: { from: 25565, to: 25599 }, socket, dockerSocket: docker.path }, () => {});
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  onTestFinished(async () => {
    server.close();
    remove();
    await docker.close();
  });
  expect((await greetHelper(openDockerHelper(socket), fast)).line).toMatch(line);
});

test("without a helper it asks a few times, then one line says so", async () => {
  const none = failing("noHelper");
  expect((await greetHelper(none, fast)).line).toMatch(/^Docker helper: not reached \(noHelper\)\. .+\.$/);
  expect(none.asked()).toBe(2);
  expect((await greetHelper(openDockerHelper(testSocket().path), fast)).line).toMatch(/^Docker helper: not reached/);
});

test("one that is still starting is waited for", async () => {
  expect((await greetHelper(failing("noHelper", "docker"), fast)).line).toBe("Docker helper: reached, but Docker does not answer it.");
});

test.each(["docker", "old", "late", "answer"] as const)("%s is said at once", async (problem) => {
  const one = failing(problem);
  expect((await greetHelper(one, fast)).line).toMatch(/^Docker helper: [^\n]+\.$/);
  expect(one.asked()).toBe(1);
});
