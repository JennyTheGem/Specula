import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { call, LONGEST, path } from "./call";
import { ApiError, ConfirmError, MustChangePasswordError, NotOwnPasswordError, SamePasswordError } from "./confirm";

const send = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", send));
afterEach(() => {
  send.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const answer = (status: number, body: unknown) => send.mockResolvedValueOnce(new Response(status === 204 ? null : typeof body === "string" ? body : JSON.stringify(body), { status }));
const sent = () => {
  const [address, { method, headers, body, mode, credentials } = {}] = send.mock.lastCall!;
  return { address, method, headers, body, mode, credentials };
};
const failure = (work: Promise<unknown>) => work.then(() => "it worked", (error: unknown) => error);

test("a call that reads sends nothing extra, one that changes says so, and JSON is named only with a body", async () => {
  answer(200, { status: "signedOut" });
  expect(await call("GET", "/api/session")).toEqual({ status: "signedOut" });
  // Any mode but the usual one would send Origin null in Firefox and Safari.
  expect(sent()).toEqual({ address: "/api/session", method: "GET", headers: {}, body: undefined, mode: undefined, credentials: undefined });
  answer(200, null);
  expect(await call("POST", "/api/session", { name: "nora", password: "ä\"\n" })).toBeNull();
  expect(sent()).toMatchObject({ method: "POST", headers: { "x-specula": "1", "content-type": "application/json" }, body: "{\"name\":\"nora\",\"password\":\"ä\\\"\\n\"}" });
  answer(204, "");
  expect(await call("DELETE", "/api/session")).toBeUndefined();
  expect(sent()).toMatchObject({ method: "DELETE", headers: { "x-specula": "1" }, body: undefined });
  expect(sent().headers).not.toHaveProperty("content-type");
});

test("whatever an id holds stays one part of the address", () => {
  expect(path`/api/accounts/${"a/../b?c#d e%"}/x/${"ö"}`).toBe("/api/accounts/a%2F..%2Fb%3Fc%23d%20e%25/x/%C3%B6");
  for (const way of ["", ".", ".."]) expect(() => path`/api/sessions/${way}`).toThrow(ApiError);
  expect(path`/api/sessions/${"..."}`).toBe("/api/sessions/...");
});

test("a refusal becomes the error the pages know", async () => {
  const known = [
    ["confirm", ConfirmError],
    ["mustChangePassword", MustChangePasswordError],
    ["notOwnPassword", NotOwnPasswordError],
    ["same", SamePasswordError],
  ] as const;
  for (const [error, type] of known) {
    answer(403, { error });
    expect(await failure(call("GET", "/api/accounts"))).toBeInstanceOf(type);
  }
  for (const code of ["invalid", "tooCommon", "signedOut", "forbidden", "unknown", "noSuchPlayer", "taken", "portsFull", "running", "busy", "mojangDown", "noDocker", "noLine", "notTaken", "banned", "offline", "gone"]) {
    answer(400, { error: code });
    const error = await failure(call("GET", "/api/accounts"));
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code, waitFor: 0 });
  }
  answer(429, { error: "wait", waitFor: 4000 });
  expect(await failure(call("POST", "/api/session"))).toMatchObject({ code: "wait", waitFor: 4000 });
  for (const [player, shown] of [["Nobody99", "Nobody99"], [{}, undefined]]) {
    answer(404, { error: "noSuchPlayer", player });
    expect(((await failure(call("PUT", "/api/servers/one/maintenance"))) as ApiError).player).toBe(shown);
  }
});

test("a refusal nobody knows is a failure, and a wait that is no time is none", async () => {
  for (const body of [{ error: "Something went wrong" }, { error: "constructor" }, { error: ["wait"] }, {}, null, "\"wait\"", []]) {
    answer(500, body);
    expect(await failure(call("GET", "/api/accounts"))).toMatchObject({ code: "failed", waitFor: 0 });
  }
  for (const waitFor of ["9", -1, null]) {
    answer(429, { error: "wait", waitFor });
    expect(await failure(call("GET", "/api/accounts"))).toMatchObject({ code: "wait", waitFor: 0 });
  }
});

test("no connection, and an answer from something else in between, each have their own code", async () => {
  send.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  expect(await failure(call("GET", "/api/session"))).toMatchObject({ code: "unreachable" });
  for (const [status, body] of [[502, ""], [500, "<h1>Bad gateway</h1>"], [200, "<!doctype html>"], [200, ""]] as const) {
    answer(status, body);
    expect(await failure(call("GET", "/api/session"))).toMatchObject({ code: "broken" });
  }
  // Cut off in the middle.
  send.mockResolvedValueOnce(new Response(new ReadableStream({ start: (stream) => stream.error(new Error("cut")) })));
  expect(await failure(call("GET", "/api/session"))).toMatchObject({ code: "unreachable" });
  // Nothing is sent twice by itself.
  expect(send).toHaveBeenCalledTimes(6);
});

test("without an answer it ends after a while, also when only the end of the answer is missing", async () => {
  vi.useFakeTimers();
  const until = (signal?: AbortSignal | null) => new Promise<never>((_, reject) => signal!.addEventListener("abort", () => reject(new DOMException("", "AbortError"))));
  const answers: (typeof fetch)[] = [(_, init) => until(init?.signal), async (_, init) => ({ status: 200, headers: new Headers(), text: () => until(init?.signal) }) as unknown as Response];
  for (const one of answers) {
    send.mockImplementationOnce(one);
    const settled = vi.fn();
    const work = failure(call("POST", "/api/session")).then(settled);
    await vi.advanceTimersByTimeAsync(LONGEST - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await work;
    expect(settled.mock.lastCall![0]).toMatchObject({ code: "late" });
  }
  answer(200, true);
  await call("GET", "/api/session");
  expect(vi.getTimerCount()).toBe(0);
});
