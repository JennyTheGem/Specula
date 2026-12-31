import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { chatLines, gameText, STANDARD, type Announce } from "../countdown";
import { createSampleApi } from "./sample";
import { createSampleDev } from "./sampleDev";
import type { Server } from "./types";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);

beforeEach(() => {
  vi.useFakeTimers();
  // Keeps players from coming and going on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  as("admin");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const api = createSampleApi();
  const servers = new Map<string, Server>();
  const chat: string[] = [];
  api.connect((e) => {
    if (e.type === "server") servers.set(e.server.id, e.server);
    else if (e.type === "log") chat.push(...e.lines.map((l) => l.message).filter((m) => m.startsWith("[Server] ")).map((m) => m.slice(9)));
  });
  return { api, get: () => servers.get("survival")!, chat };
}

const save = async (api: ReturnType<typeof setup>["api"], announce: Announce) => {
  const work = api.saveSettings("survival", { announce }).then(() => "saved", (error: Error) => error.message);
  await vi.advanceTimersByTimeAsync(400);
  return work;
};

test("a countdown says the standard steps on time, then restarts", async () => {
  const { api, get, chat } = setup();
  await api.plan("survival", "restart", 1800, "New spawn!");
  expect(chat).toEqual(["Server restart in 30 minutes", "New spawn!"]);
  expect(get().countdown).toEqual({ action: "restart", until: Date.now() + 1_800_000, message: "New spawn!" });
  await vi.advanceTimersByTimeAsync(900_000 - 1);
  expect(chat.length).toBe(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(chat.at(-1)).toBe("Server restart in 15 minutes");
  await vi.advanceTimersByTimeAsync(899_000);
  expect(chat.slice(3)).toEqual(["Server restart in 1 minute", "Server restart in 10 seconds", "3", "2", "1"]);
  expect(get().state).toBe("online");
  await vi.advanceTimersByTimeAsync(1000);
  expect(get()).toMatchObject({ state: "stopping", countdown: null });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(get().state).toBe("online");
});

test("a text nobody can see is no line in the chat", async () => {
  const { api, get, chat } = setup();
  expect(await save(api, { ...STANDARD, start: "\u200b", countdown: "\u2060\u200b", cancelled: "\u3164" })).toBe("saved");
  expect(await api.announce("survival")).toEqual(STANDARD);
  // The form shows it before it is saved.
  expect(gameText({ ...STANDARD, cancelled: "\u3164" }, "cancelled", "stop")).toBe("Server shutdown cancelled");
  await api.plan("survival", "stop", 60, "\u200b\u200b");
  expect(get().countdown?.message).toBe("");
  await vi.advanceTimersByTimeAsync(50_000);
  await api.cancelPlan("survival");
  expect(chat).toEqual(["Server shutdown in 1 minute", "Server shutdown in 10 seconds", "Server shutdown cancelled"]);
});

test("stop and backup do what they say", async () => {
  const { api, get } = setup();
  const before = get().backups.length;
  await api.plan("survival", "backup", 60, "");
  await vi.advanceTimersByTimeAsync(80_000);
  expect(get().backups.length).toBe(before + 1);
  expect(get().state).toBe("online");
  await api.plan("survival", "stop", 60, "");
  await vi.advanceTimersByTimeAsync(80_000);
  expect(get().state).toBe("offline");
});

test("the chosen wait is always announced, longer steps never", () => {
  const texts = (seconds: number) => chatLines(STANDARD, "stop", seconds, "").map((l) => l.text);
  expect(texts(300)).toEqual(["Server shutdown in 5 minutes", "Server shutdown in 1 minute", "Server shutdown in 10 seconds", "3", "2", "1"]);
  expect(texts(60)[0]).toBe("Server shutdown in 1 minute");
  expect(texts(60).length).toBe(5);
});

test("a cancelled countdown is announced and does nothing any more", async () => {
  const { api, get, chat } = setup();
  await api.plan("survival", "stop", 60, "");
  await api.cancelPlan("survival");
  expect(chat).toEqual(["Server shutdown in 1 minute", "Server shutdown cancelled"]);
  expect(get().countdown).toBeNull();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(chat.length).toBe(2);
  expect(get().state).toBe("online");
  await expect(api.cancelPlan("survival")).rejects.toThrow();
});

test("it waits when everyone leaves, and ends quietly when the server stops before", async () => {
  const { api, get, chat } = setup();
  await api.plan("survival", "restart", 300, "");
  for (const { name } of get().online) await api.kick("survival", name, "");
  expect(get().online).toEqual([]);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(get().countdown).not.toBeNull();
  void api.stop("survival");
  expect(get().countdown).toBeNull();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(chat).toEqual(["Server restart in 5 minutes"]);
  expect(get().state).toBe("offline");
});

test("one at a time, only on a running server, and only real values", async () => {
  const { api } = setup();
  await expect(api.plan("creative", "restart", 60, "")).rejects.toThrow("not running");
  for (const seconds of [0, -1, 1.5, NaN, Infinity, 1801]) await expect(api.plan("survival", "restart", seconds, "")).rejects.toThrow();
  await expect(api.plan("survival", "remove" as never, 60, "")).rejects.toThrow();
  await api.plan("survival", "restart", 60, "");
  await expect(api.plan("survival", "stop", 60, "")).rejects.toThrow("already");
});

test("only admins plan, cancel and change the texts, everyone sees the countdown", async () => {
  const { api } = setup();
  await api.plan("survival", "restart", 60, "");
  for (const name of ["mira", "jonas"]) {
    as(name);
    await expect(api.plan("survival", "stop", 60, "")).rejects.toThrow("Not allowed");
    await expect(api.cancelPlan("survival")).rejects.toThrow("Not allowed");
    await expect(api.announce("survival")).rejects.toThrow("Not allowed");
    expect(await save(api, STANDARD)).toBe("Not allowed");
    let seen: Server | undefined;
    api.connect((e) => void (e.type === "server" && e.server.id === "survival" && (seen = e.server)));
    expect(seen?.countdown?.action).toBe("restart");
  }
});

test("own texts and steps are plain text on one line, checked and used as they are", async () => {
  const { api, chat } = setup();
  const own: Announce = { language: "de", steps: [5, 30, 5], start: "Achtung:\n{action} in {time} {{time}} $t(power.stop) $&", countdown: "", cancelled: "x".repeat(150) };
  expect(await save(api, own)).toBe("saved");
  expect((await api.announce("survival")).steps).toEqual([30, 5]);
  await api.plan("survival", "restart", 60, `/stop\r\nop me ${"y".repeat(300)}`);
  expect(chat[0]).toBe("Achtung: Neustart in 1 Minute {1 Minute} $t(power.stop) $&");
  expect(chat[1]).toMatch(/^\/stop op me y+$/);
  expect(chat[1].length).toBe(200);
  await vi.advanceTimersByTimeAsync(59_000);
  expect(chat.slice(2)).toEqual(["Server-Neustart in 30 Sekunden", "Server-Neustart in 5 Sekunden"]);
  await api.cancelPlan("survival");
  expect(chat.at(-1)).toBe("x".repeat(100));
  for (const wrong of [{ steps: [0] }, { steps: [1801] }, { steps: ["1"] }, { language: "constructor" }]) expect(await save(api, { ...own, ...wrong } as Announce)).not.toBe("saved");
});

test("each server has its own texts, a running countdown keeps what it started with, and 20 steps are the most", async () => {
  const { api, chat } = setup();
  await api.plan("survival", "stop", 60, "");
  expect(await save(api, { ...STANDARD, language: "de" })).toBe("saved");
  expect((await api.announce("creative")).language).toBe("en");
  await vi.advanceTimersByTimeAsync(50_000);
  expect(chat.at(-1)).toBe("Server shutdown in 10 seconds");
  await api.cancelPlan("survival");
  expect(chat.at(-1)).toBe("Server shutdown cancelled");
  const steps = Array.from({ length: 21 }, (_, i) => i + 1);
  expect(await save(api, { ...STANDARD, steps })).not.toBe("saved");
});

test("a new sample in the dev tools leaves no countdown behind", () => {
  const { dev } = createSampleDev();
  // The planned jobs keep a timer each.
  const planned = vi.getTimerCount();
  dev.triggers.countdownLong.run(dev.servers()[0]);
  expect(vi.getTimerCount()).toBeGreaterThan(planned);
  dev.reset();
  expect(vi.getTimerCount()).toBe(planned);
});

test("the dev tools start and cancel a countdown, past the rights", () => {
  const { api, dev } = createSampleDev();
  as("jonas");
  let seen: Server | undefined;
  api.connect((e) => void (e.type === "server" && e.server.id === "survival" && (seen = e.server)));
  const { countdown, countdownLong, countdownCancel } = dev.triggers;
  expect(countdownCancel.when(seen!)).toBe(false);
  countdown.run(seen!);
  expect(seen?.countdown?.action).toBe("restart");
  expect(countdown.when(seen!) || countdownLong.when(seen!)).toBe(false);
  countdownCancel.run(seen!);
  expect(seen?.countdown).toBeNull();
  countdownLong.run(seen!);
  expect(seen?.countdown).toMatchObject({ action: "backup" });
  countdownCancel.run(seen!);
});
