import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DAILY_BACKUP, type Job } from "../schedule";
import { createSampleApi } from "./sample";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";
import { createSampleDev } from "./sampleDev";
import { own } from "./testOwn";
import type { Server } from "./types";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);
const at = (iso: string) => Date.parse(iso);
// 03:00 in Berlin, on a Monday.
const NIGHT = at("2026-12-28T02:00:00Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const backup = (patch: Partial<Job> = {}): Job => ({ id: "b", ...DAILY_BACKUP, ...patch });
const restart = (patch: Partial<Job> = {}): Job => ({ id: "r", ...DAILY_BACKUP, action: "restart", ...patch });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NIGHT);
  // Keeps players from coming and going on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  as("admin");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const save = async (api: ReturnType<typeof createSampleApi>, id: string, jobs: Job[]) => {
  // New times for a backup need it.
  const work = own(api).confirmPassword("long enough").then(() => api.saveSettings(id, { schedule: { jobs } })).then(() => "saved", (error: Error) => error.message);
  await pass(800);
  return work;
};

async function setup(jobs: Job[], id = "survival") {
  const api = createSampleApi();
  const seen: Server[] = [];
  const chat: string[] = [];
  const told: number[] = [];
  api.connect((e) => {
    if (e.type === "server" && e.server.id === id) seen.push(e.server);
    else if (e.type === "log" && e.serverId === id) chat.push(...e.lines.map((l) => l.message).filter((m) => m.startsWith("[Server] ")).map((m) => m.slice(9)));
    else if (e.type === "settings") told.push(Date.now());
  });
  expect(await save(api, id, jobs)).toBe("saved");
  const get = () => seen.at(-1)!;
  const skipped = async () => (await api.settings(id)).schedule.skipped;
  // Back on the full second.
  await pass(200);
  return { api, get, chat, skipped, told, stopped: () => seen.filter((s, i) => s.state === "stopping" && seen[i - 1]?.state !== "stopping").length };
}

test("the countdown starts early enough, in the server's own words, and the backup happens on time", async () => {
  const { api, get, chat, skipped } = await setup([backup()]);
  const before = get().backups.length;
  const settings = api.saveSettings("survival", { announce: { language: "de", steps: [60], start: "{action} in {time}!" } });
  await pass(1000);
  await settings;
  expect(get().nextJob).toEqual({ action: "backup", at: NIGHT + HOUR, timeZone: "Europe/Berlin" });
  await pass(44 * MINUTE + 57_000);
  expect(get().countdown).toBeNull();
  await pass(2000);
  expect(get().countdown).toMatchObject({ action: "backup", until: NIGHT + HOUR });
  expect(chat).toEqual(["Neustart für ein Backup in 15 Minuten!"]);
  // The one that counts is not the next one any more.
  expect(get().nextJob?.at).toBe(NIGHT + 25 * HOUR);
  await pass(15 * MINUTE - 1000);
  expect(chat[1]).toBe("Server-Neustart für ein Backup in 1 Minute");
  expect(get()).toMatchObject({ state: "stopping", countdown: null, backingUp: true });
  await pass(MINUTE);
  expect(get().state).toBe("online");
  expect(get().backups.length).toBe(before + 1);
  expect(get().backups[0].automatic).toBe(true);
  expect(await skipped()).toEqual([]);
  await pass(24 * HOUR);
  expect(get().backups.length).toBe(before + 2);
});

test("without a notice it happens at once, and nobody is told", async () => {
  const { get, chat } = await setup([restart({ wait: 0 })]);
  await pass(HOUR - 1001);
  expect(get().state).toBe("online");
  await pass(1);
  expect(get()).toMatchObject({ state: "stopping", countdown: null });
  expect(chat).toEqual([]);
});

test("a stopped server gets its backup without a countdown and stays stopped, a restart is skipped", async () => {
  const { get, skipped } = await setup([backup(), restart({ time: "05:00" })], "modded");
  await pass(HOUR - 1001);
  expect(get().backingUp).toBe(false);
  await pass(1);
  expect(get()).toMatchObject({ backingUp: true, countdown: null });
  await pass(2 * HOUR);
  expect(get()).toMatchObject({ state: "crashed", backingUp: false });
  expect(get().backups.length).toBe(1);
  expect(await skipped()).toEqual([{ job: "r", at: NIGHT + 2 * HOUR, why: "stopped" }]);
});

test("a backup and a restart at the same time are one backup, announced as early as either wants", async () => {
  const { get, chat, stopped, skipped } = await setup([restart({ wait: 30 * 60 }), backup({ wait: 60 })]);
  await pass(30 * MINUTE);
  expect(get().countdown).toMatchObject({ action: "backup", until: NIGHT + HOUR });
  expect(chat[0]).toBe("Server restart for a backup in 30 minutes");
  await pass(HOUR);
  expect([stopped(), await skipped()]).toEqual([1, []]);
});

test("on a stopped server only the backup of the two happens", async () => {
  const { get, skipped } = await setup([restart(), backup()], "modded");
  await pass(2 * HOUR);
  expect(get().backups.length).toBe(1);
  expect((await skipped()).map(({ job, why }) => [job, why])).toEqual([["r", "stopped"]]);
});

test("while a countdown or a backup runs a job is skipped, not put off, and the list says why until it worked", async () => {
  const { api, get, skipped, stopped, told } = await setup([restart()]);
  await pass(40 * MINUTE);
  await api.plan("survival", "stop", 30 * 60, "");
  told.length = 0;
  await pass(10 * MINUTE);
  expect(await skipped()).toEqual([{ job: "r", at: NIGHT + HOUR, why: "countdown" }]);
  expect(told.length).toBe(1);
  await api.cancelPlan("survival");
  await pass(HOUR);
  expect(stopped()).toBe(0);

  // A second before the next countdown.
  await pass(NIGHT + 24 * HOUR + 45 * MINUTE - 1000 - Date.now());
  void api.createBackup("survival");
  await pass(1000);
  expect(await skipped()).toEqual([{ job: "r", at: NIGHT + 25 * HOUR, why: "backup" }]);
  await pass(24 * HOUR + 20 * MINUTE);
  expect(await skipped()).toEqual([]);
  expect(get().state).toBe("online");
  expect(stopped()).toBe(2);
});

test("a job that was missed is not run late", async () => {
  const { api, get, skipped, stopped } = await setup([restart()]);
  // The machine slept.
  vi.setSystemTime(NIGHT + 50 * HOUR);
  await pass(MINUTE);
  expect(await skipped()).toEqual([{ job: "r", at: NIGHT + 49 * HOUR, why: "missed" }]);
  expect([stopped(), get().countdown]).toEqual([0, null]);
  expect(get().nextJob?.at).toBe(NIGHT + 73 * HOUR);
  // Switched on again it starts from now.
  await save(api, "survival", [restart({ on: false })]);
  expect(get().nextJob).toBeNull();
  await pass(72 * HOUR);
  await save(api, "survival", [restart()]);
  expect((await skipped())[0].at).toBe(NIGHT + 49 * HOUR);
  expect(get().nextJob?.at).toBe(NIGHT + 145 * HOUR);
});

test("a server that comes online in between gets a shorter countdown, still on time", async () => {
  const { api, get } = await setup([backup()], "creative");
  await pass(50 * MINUTE);
  expect(get().countdown).toBeNull();
  void api.start("creative");
  await pass(10_000);
  expect(get().state).toBe("online");
  expect(Math.abs(get().countdown!.until - (NIGHT + HOUR))).toBeLessThan(1000);
});

test("a server that stops during the countdown still gets its backup, one that was cancelled does not", async () => {
  const { api, get } = await setup([backup()]);
  const before = get().backups.length;
  await pass(50 * MINUTE);
  void api.stop("survival");
  await pass(20 * MINUTE);
  expect(get()).toMatchObject({ state: "offline", countdown: null });
  expect(get().backups.length).toBe(before + 1);

  void api.start("survival");
  await pass(24 * HOUR - 20 * MINUTE);
  expect(get().countdown).not.toBeNull();
  await api.cancelPlan("survival");
  await pass(HOUR);
  expect(get().backups.length).toBe(before + 1);
});

test("a restart or a crash during the countdown does not lose the backup, one by hand is enough", async () => {
  const { api, get } = await setup([backup()]);
  const before = get().backups.length;
  await pass(50 * MINUTE);
  await Promise.all([api.restart("survival"), pass(10_000)]);
  expect(get()).toMatchObject({ state: "online", countdown: { action: "backup" }, nextJob: { at: NIGHT + 25 * HOUR } });
  // Still on its way down when the time comes.
  await pass(NIGHT + HOUR - 500 - Date.now());
  void api.stop("survival");
  await pass(MINUTE);
  expect(get()).toMatchObject({ state: "offline", backingUp: false });
  expect(get().backups.length).toBe(before + 1);

  void api.start("survival");
  await pass(24 * HOUR - 10 * MINUTE);
  expect(get().countdown).not.toBeNull();
  void api.createBackup("survival");
  await pass(HOUR);
  expect(get()).toMatchObject({ state: "online", countdown: null });
  expect(get().backups.length).toBe(before + 2);
});

test("a job that was removed during its countdown does not come back when the server stops", async () => {
  const { api, get } = await setup([backup()]);
  const before = get().backups.length;
  await pass(50 * MINUTE);
  await save(api, "survival", []);
  void api.stop("survival");
  await pass(HOUR);
  expect(get().backups.length).toBe(before);
});

test("a countdown that starts with the save uses the texts of that save", async () => {
  const { api, chat } = await setup([]);
  await Promise.all([own(api).confirmPassword("long enough"), pass(400)]);
  await Promise.all([api.saveSettings("survival", { announce: { start: "Soon!" }, schedule: { jobs: [backup({ time: "03:10" })] } }), pass(400)]);
  expect(chat).toEqual(["Soon!"]);
});

test("a save during the countdown does not start it again", async () => {
  const { api, get, skipped } = await setup([backup()]);
  await pass(50 * MINUTE);
  await save(api, "survival", [backup({ days: [1, 2, 3] })]);
  expect(await skipped()).toEqual([]);
  expect(get().nextJob?.at).toBe(NIGHT + 25 * HOUR);
  await save(api, "survival", [backup({ days: [1, 2, 3], wait: 60 })]);
  expect(get().nextJob?.at).toBe(NIGHT + 25 * HOUR);
});

test("only admins see and change it, and a wrong job saves nothing", async () => {
  const { api } = await setup([backup()]);
  expect(await save(api, "survival", [backup({ days: [] })])).toContain("jobs is not valid");
  expect(await save(api, "survival", Array.from({ length: 21 }, (_, i) => backup({ id: `${i}` })))).toContain("not valid");
  await expect(Promise.all([api.saveSettings("survival", { backups: { keep: 3 }, schedule: { skipped: [] } }), pass(400)])).rejects.toThrow("skipped");
  expect((await api.settings("survival")).backups.keep).toBe(10);
  for (const name of ["mira", "jonas"]) {
    as(name);
    expect(await save(api, "survival", [])).toBe("Not allowed");
    let seen: Server | undefined;
    api.connect((e) => void (e.type === "server" && e.server.id === "survival" && (seen = e.server)));
    expect(seen?.nextJob).toBeNull();
  }
  as("admin");
  expect((await api.settings("survival")).schedule.jobs).toEqual([backup()]);
});

test("the timers end with a removed server and with the sample, the first server starts with a daily backup", async () => {
  const { dev } = createSampleDev();
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  dev.removeServers();
  expect(vi.getTimerCount()).toBe(0);

  const api = createSampleApi();
  const sure = own(api).confirmPassword("long enough");
  await pass(600);
  await sure;
  const before = vi.getTimerCount();
  await api.removeServer("creative");
  expect(vi.getTimerCount()).toBe(before - 1);

  localStorage.removeItem("specula-sample-session");
  const code = api.sendSetupCode(SAMPLE_SETUP_CODE);
  await pass(600);
  await code;
  const done = api.finishSetup({ user: "admin", password: "long enough", discordToken: "", eula: true, server: { name: "First", type: "Fabric", version: "26.4.1", memory: 2 } });
  await pass(600);
  await done;
  expect((await api.settings("first")).schedule.jobs).toMatchObject([{ action: "backup", time: "04:00", days: [1, 2, 3, 4, 5, 6, 7], on: true }]);
});

test("the dev tools make the next job due in 20 seconds, and it comes again as planned", async () => {
  const { dev } = createSampleDev();
  const get = () => dev.servers()[0];
  const { job } = dev.triggers;
  expect(job.when(get())).toBe(true);
  job.run(get());
  expect(get().countdown).toMatchObject({ action: "backup", until: NIGHT + 20_000 });
  await pass(20_000);
  expect(get().state).toBe("stopping");
  expect(get().nextJob?.at).toBe(NIGHT + HOUR);
  expect(job.when(dev.servers()[2])).toBe(false);
  dev.reset();
});

test("the dev tools can make the next job a missed one", async () => {
  const { api, dev } = createSampleDev();
  dev.triggers.jobMissed.run(dev.servers()[0]);
  expect((await api.settings("survival")).schedule.skipped).toContainEqual(expect.objectContaining({ job: "j1", why: "missed" }));
  expect(dev.servers()[0].countdown).toBeNull();
  dev.reset();
});
