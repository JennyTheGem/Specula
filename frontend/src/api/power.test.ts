import { beforeEach, expect, test, vi } from "vitest";

import { createPower } from "./power";
import type { ServerEvent } from "./types";

const send = vi.fn<typeof fetch>();
let tell: (event: ServerEvent) => void;
const heard = vi.fn();
const power = createPower((onEvent) => ((tell = onEvent), () => {}));
beforeEach(() => {
  power.drop();
  heard.mockClear();
  send.mockReset();
  vi.stubGlobal("fetch", send);
  power.connect(heard);
});
const answer = (body: object, status = 200) => send.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const is = (state: string, trouble: string | null = null, id = "one") => tell({ type: "server", server: { id, state, trouble } } as ServerEvent);
/** What came of it so far. */
function watch(work: Promise<void>) {
  const seen = { end: "waits" };
  work.then(() => (seen.end = "done"), (error: { code: string }) => (seen.end = error.code));
  return async () => (await new Promise((resolve) => setTimeout(resolve)), seen.end);
}

test.each([
  ["start", ["starting"], "online"],
  ["stop", ["stopping"], "offline"],
  ["restart", ["stopping", "starting"], "online"],
] as const)("%s is over once the server got there, and not before", async (action, way, last) => {
  answer({ state: way[0] });
  const end = watch(power[action]("one"));
  // Something else about it, before it began.
  is(last);
  expect(await end()).toBe("waits");
  for (const state of way) is(state);
  is(last, null, "two");
  expect(await end()).toBe("waits");
  is(last);
  expect([await end(), heard.mock.calls.length, send.mock.calls]).toEqual(["done", way.length + 3, [[`/api/servers/one/${action}`, expect.objectContaining({ method: "POST" })]]]);
});

test("one that does not get there failed", async () => {
  for (const [action, state, trouble] of [["start", "offline", "portTaken"], ["start", "crashed", null], ["restart", "offline", "failed"], ["restart", "online", "notStopped"], ["stop", "online", "notStopped"]] as const) {
    answer({ state: "starting" });
    const end = watch(power[action]("one"));
    await end();
    is(state, trouble);
    expect(await end(), `${action} ${state}`).toBe("failed");
  }
  // It ended, only not well.
  answer({ state: "stopping" });
  const end = watch(power.stop("one"));
  await end();
  is("offline", "unclean");
  expect(await end()).toBe("done");
});

test("one that someone stops before it is up did not fail, and one that crashed meanwhile is off", async () => {
  for (const way of [["start", ["starting"]], ["restart", ["stopping", "starting"]]] as const) {
    answer({ state: way[1][0] });
    const end = watch(power[way[0]]("one"));
    for (const state of way[1]) is(state);
    expect(await end()).toBe("waits");
    answer({ state: "stopping" });
    const stopped = watch(power.stop("one"));
    is("stopping");
    expect([await end(), await stopped()]).toEqual(["done", "waits"]);
    is("offline");
    expect(await stopped()).toBe("done");
  }
  // The live data broke off in between.
  answer({ state: "starting" });
  const end = watch(power.start("one"));
  await end();
  is("stopping");
  expect(await end()).toBe("done");
  answer({ state: "crashed" });
  expect(await watch(power.stop("one"))()).toBe("done");
});

test("the end can come before the answer, and nothing to do is an end", async () => {
  let go!: (response: Response) => void;
  send.mockReturnValueOnce(new Promise((resolve) => (go = resolve)));
  const fast = watch(power.start("one"));
  is("starting");
  is("online");
  expect(await fast()).toBe("waits");
  go(new Response('{"state":"starting"}'));
  expect(await fast()).toBe("done");
  answer({ state: "online" });
  expect(await watch(power.start("one"))()).toBe("done");
});

test("what the backend refuses fails at once, and nobody waits for a server that is gone or after the sign-out", async () => {
  answer({ error: "busy" }, 503);
  expect(await watch(power.start("one"))()).toBe("busy");
  expect(await watch(power.start(".."))()).toBe("unknown");
  for (const over of [() => tell({ type: "removed", serverId: "one" }), () => tell({ type: "ended" }), () => power.drop()]) {
    answer({ state: "starting" });
    const end = watch(power.start("one"));
    expect(await end()).toBe("waits");
    over();
    expect(await end()).toBe("failed");
  }
});
