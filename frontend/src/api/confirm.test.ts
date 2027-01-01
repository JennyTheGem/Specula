import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DAILY_BACKUP, type Job } from "../schedule";
import { ConfirmError } from "./confirm";
import { createSample } from "./sample";
import { own, typed } from "./testOwn";

const MINUTE = 60_000;
const access = { admin: false, servers: {} };
const DAILY = { id: "j1", ...DAILY_BACKUP };
const RESTART: Job = { ...DAILY, id: "r", action: "restart" };

beforeEach(() => {
  vi.useFakeTimers();
  // Signed in long ago.
  localStorage.setItem("specula-sample-session", "owner");
});
afterEach(() => vi.useRealTimers());

function setup() {
  const { api, hands } = createSample();
  /** What it answers, or how it fails. */
  const settle = async <T>(work: Promise<T>) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(500)]))[0];
  const confirm = () => settle(own(api).confirmPassword("long enough"));
  const [backup] = hands.servers()[0].backups;
  return { api, hands, settle, confirm, backup };
}

test("every dangerous action fails without the password, changes nothing, and works right after it", async () => {
  const { api, hands, settle, confirm, backup } = setup();
  const dangerous: [string, () => Promise<unknown>][] = [
    ["a new account", () => api.addAccount({ ...access, name: "nele", password: "long enough" })],
    ["a new admin", () => api.addAccount({ ...access, admin: true, name: "nils", password: "long enough" })],
    ["a role on another server", () => api.changeAccount("a3", { servers: { creative: "helper" } })],
    ["a helper becomes a moderator", () => api.changeAccount("a3", { servers: { survival: "moderator" } })],
    ["a role given beside one that is taken", () => api.changeAccount("a3", { admin: false, servers: { survival: null, modded: "helper" } })],
    ["a moderator's password", () => api.changeAccount("a2", { password: "long enough" })],
    ["a moderator becomes an admin", () => api.changeAccount("a2", { admin: true })],
    ["an admin's password", () => api.changeAccount("a2", { password: "long enough" })],
    ["a role taken from an admin", () => api.changeAccount("a2", { servers: { survival: null } })],
    ["an admin loses the role", () => api.changeAccount("a2", { admin: false })],
    ["a removed admin", () => api.removeAccount("a4")],
    ["a backup's address", () => api.backupLink("survival", backup.id)],
    ["a restored backup", () => api.restoreBackup("creative", hands.servers()[1].backups[0].id).then(() => vi.advanceTimersByTimeAsync(5000))],
    ["a deleted backup", () => api.deleteBackup("survival", backup.id)],
    ["fewer backups", () => api.saveSettings("survival", { general: { name: "Other" }, backups: { keep: 9 } })],
    ["another backup time", () => api.saveSettings("survival", { schedule: { jobs: [{ ...DAILY, time: "05:10" }] } })],
    ["a new planned backup", () => api.saveSettings("survival", { schedule: { jobs: [{ ...DAILY, time: "05:10" }, { ...DAILY, id: "j9" }] } })],
    ["a restart that becomes a backup", () => api.saveSettings("modded", { schedule: { jobs: [{ ...RESTART, action: "backup" }] } })],
    ["a planned backup switched on again", () => api.saveSettings("survival", { schedule: { jobs: [{ ...DAILY, id: "j9" }, { ...DAILY, id: "j10" }] } })],
    ["a removed server", () => api.removeServer("creative")],
    ["another bot token", () => api.setDiscordToken("one.two.three")],
    ["no bot token", () => api.removeDiscordToken()],
  ];
  hands.expirePassword();
  await settle(api.saveSettings("modded", { schedule: { jobs: [RESTART] } }));
  const all = async () => JSON.stringify([hands.servers(), await api.accounts(), await api.settings("survival"), await api.settings("modded"), await api.discord()]);
  for (const [name, run] of dangerous) {
    hands.expirePassword();
    const before = await all();
    const refused = await settle(run());
    expect(refused, name).toBeInstanceOf(ConfirmError);
    expect(refused, name).toMatchObject({ code: "confirm" });
    expect(await all(), name).toBe(before);
    expect(await confirm(), name).toBe(10 * MINUTE);
    expect(await settle(run()), name).not.toBeInstanceOf(Error);
  }
  expect(hands.servers().map((s) => s.name)).toEqual(["Other", "Modded"]);
});

test("harmless actions never ask", async () => {
  const { api, settle } = setup();
  const plan = (id: string, ...jobs: Job[]) => settle(api.saveSettings(id, { schedule: { jobs } }));
  expect(await plan("modded", RESTART)).not.toBeInstanceOf(Error);
  expect(await plan("survival", { ...DAILY, wait: 0 })).not.toBeInstanceOf(Error);
  expect(await plan("survival", { ...DAILY, on: false })).not.toBeInstanceOf(Error);
  // On again is a new one.
  expect(await plan("survival", DAILY)).toBeInstanceOf(ConfirmError);
  expect(await plan("survival")).not.toBeInstanceOf(Error);
  const harmless: Promise<unknown>[] = [
    api.saveSettings("survival", { general: { name: "Renamed" }, backups: { keep: 11 } }),
    api.saveSettings("creative", { backups: { keep: 10 } }),
    api.changeAccount("a2", { servers: { survival: "helper" } }),
    api.changeAccount("a2", { admin: false, servers: { survival: null, gone: "moderator" } }),
    api.changeAccount("a4", { admin: true, servers: { survival: null } }),
    api.removeAccount("a3"),
    api.addServer({ name: "New", type: "Fabric", version: "26.4.1", memory: 2 }),
  ];
  for (const work of harmless) expect(await settle(work)).not.toBeInstanceOf(Error);
});

test("signing in counts, a reload keeps it, and after 10 minutes it is over", async () => {
  const { api, settle, backup } = setup();
  expect(await settle(api.signIn("owner", "long enough"))).toMatchObject({ confirmedFor: 10 * MINUTE });
  await vi.advanceTimersByTimeAsync(9 * MINUTE);
  expect(await settle(createSample().api.backupLink("survival", backup.id))).toContain("data:");
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(await settle(api.backupLink("survival", backup.id))).toBeInstanceOf(ConfirmError);
  expect(await api.session()).toMatchObject({ confirmedFor: 0 });
});

test("a wrong password confirms nothing, and nobody confirms for another session", async () => {
  const { api, hands, settle, backup } = setup();
  expect(await settle(own(api).confirmPassword("wrong"))).toBeNull();
  expect(await settle(api.backupLink("survival", backup.id))).toBeInstanceOf(ConfirmError);
  const late = api.confirmPassword("a1", typed("long enough"));
  localStorage.setItem("specula-sample-session", "someone");
  expect(await settle(late)).toMatchObject({ code: "otherAccount" });
  expect(hands.session()).toMatchObject({ account: { name: "someone" }, confirmedFor: 0 });
  hands.saveSession("");
  expect(await settle(own(api).confirmPassword("long enough"))).toBeInstanceOf(Error);
});

test("who may not do it hears that, not a question for the password", async () => {
  const { api, settle } = setup();
  localStorage.setItem("specula-sample-session", "mira");
  expect(await settle(api.removeServer("creative"))).toMatchObject({ message: "Not allowed" });
  expect(await settle(api.backupLink("survival", "x"))).toMatchObject({ message: "Not allowed" });
});

test("the password is saved nowhere", async () => {
  const { api, settle } = setup();
  await settle(api.signIn("owner", "very secret one"));
  await settle(own(api).confirmPassword("very secret one"));
  expect(JSON.stringify({ ...localStorage })).not.toContain("secret");
});

test("an admin's password asks too when the same change takes the admin right away", async () => {
  const { api, hands, settle } = setup();
  await settle(own(api).confirmPassword("long enough"));
  await settle(api.changeAccount("a2", { admin: true }));
  hands.expirePassword();
  expect(await settle(api.changeAccount("a2", { admin: false, password: "long enough" }))).toBeInstanceOf(ConfirmError);
  expect((await api.accounts()).find((a) => a.id === "a2")?.admin).toBe(true);
});

test("an empty password confirms nothing, and a clock that was set back makes it ask", async () => {
  const { api, settle, backup } = setup();
  expect(await settle(own(api).confirmPassword(""))).toBeNull();
  await settle(own(api).confirmPassword("long enough"));
  vi.setSystemTime(Date.now() - 24 * 60 * MINUTE);
  expect(await settle(api.backupLink("survival", backup.id))).toBeInstanceOf(ConfirmError);
});
