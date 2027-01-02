import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { connect, FIRST } from "./stream";
import type { ServerEvent } from "./types";

class Source {
  static all: Source[] = [];
  onmessage: ((message: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  url: string;
  constructor(url: string) {
    this.url = url;
    Source.all.push(this);
  }
  close() {
    this.closed = true;
  }
  say = (data: unknown) => this.onmessage?.({ data: typeof data === "string" ? data : JSON.stringify(data) });
}

let seen: ServerEvent[];
let stop: () => void;
let source: Source;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("EventSource", Source);
  Source.all = [];
  seen = [];
  stop = connect((event) => seen.push(event));
  [source] = Source.all;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("each message is one event, and what is none is left out", () => {
  expect(source.url).toBe("/api/events");
  for (const none of ["", "no json", "null", "7", "[]", "{}", { type: "constructor" }, { type: "toString" }, { type: 1 }, { type: "somethingNew" }]) source.say(none);
  expect(seen).toEqual([]);
  source.say({ type: "owner", id: "a1" });
  source.say({ type: "password", own: true });
  source.say({ type: "ready" });
  source.say({ type: "usage", serverId: "survival", memory: 1, cpu: 2 });
  expect(seen).toEqual([{ type: "owner", id: "a1" }, { type: "password", own: true }, { type: "ready" }, { type: "usage", serverId: "survival", memory: 1, cpu: 2 }]);
  expect(source.closed).toBe(false);
});

test("an error closes it and is told once, and it never connects again by itself", async () => {
  source.say({ type: "ready" });
  source.onerror!();
  source.onerror?.();
  source.say({ type: "sessions" });
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(seen).toEqual([{ type: "ready" }, { type: "lost" }]);
  expect(source.closed).toBe(true);
  expect(Source.all).toHaveLength(1);
});

test.each<ServerEvent>([{ type: "ended" }, { type: "password", own: false }, { type: "lost" }])("nothing comes after %o", (last) => {
  source.say(last);
  source.onerror?.();
  source.say({ type: "ready" });
  expect(seen).toEqual([last]);
  expect(source.closed).toBe(true);
});

test("without a first event it counts as lost after a while, with one it waits for ever", async () => {
  await vi.advanceTimersByTimeAsync(FIRST);
  expect(seen).toEqual([{ type: "lost" }]);
  seen = [];
  connect((event) => seen.push(event));
  Source.all[1].say({ type: "ready" });
  await vi.advanceTimersByTimeAsync(10 * FIRST);
  expect(seen).toEqual([{ type: "ready" }]);
});

test("whoever stops it hears nothing more", async () => {
  stop();
  source.onerror?.();
  source.say({ type: "ready" });
  await vi.advanceTimersByTimeAsync(FIRST);
  expect(seen).toEqual([]);
  expect(source.closed).toBe(true);
});
