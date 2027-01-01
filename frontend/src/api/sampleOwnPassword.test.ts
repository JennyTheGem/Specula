import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { MustChangePasswordError, NotOwnPasswordError, SamePasswordError } from "./confirm";
import { createSample } from "./sample";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";
import { own, typed } from "./testOwn";
import type { ServerEvent } from "./types";

const MINUTE = 60_000;
const KEY = "specula-sample-session";
const NEW = "long enough";
const as = (name: string, more: object = {}) => localStorage.setItem(KEY, JSON.stringify({ name, admin: true, typedAt: Date.now(), ...more }));

beforeEach(() => {
  vi.useFakeTimers();
  as("owner");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const { api, hands } = createSample();
  const settle = async <T>(work: Promise<T>) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(1000)]))[0];
  /** Asked as the owner, whoever is signed in. */
  const read = async () => {
    const before = localStorage.getItem(KEY)!;
    as("owner");
    const all = await api.accounts();
    localStorage.setItem(KEY, before);
    return all;
  };
  const isOwn = async (name: string) => (await read()).find((a) => a.name === name)?.ownPassword;
  const owner = async () => (await read()).filter((a) => a.owner).map((a) => a.name);
  const listen = (name: string) => {
    as(name);
    const events: ServerEvent[] = [];
    api.connect((e) => events.push(e));
    return events;
  };
  return { api, hands, settle, isOwn, owner, listen };
}

test("a new account and a password set by someone else are marked, any other change keeps it as it was", async () => {
  const { api, settle, isOwn } = setup();
  await settle(api.addAccount({ name: "nils", password: NEW, admin: true, servers: {} }));
  expect(await isOwn("nils")).toBe(false);

  expect(await isOwn("admin")).toBe(true);
  await settle(api.changeAccount("a4", { admin: false, servers: {} }));
  expect(await isOwn("admin")).toBe(true);
  await settle(api.changeAccount("a4", { admin: true, servers: {}, password: "short" }));
  expect(await isOwn("admin")).toBe(true);
  await settle(api.changeAccount("a4", { admin: true, servers: {}, password: NEW }));
  expect(await isOwn("admin")).toBe(false);
  // Nobody can take it off from outside.
  await settle(api.changeAccount("a4", { admin: false, servers: {}, ownPassword: true } as never));
  expect(await isOwn("admin")).toBe(false);
});

test("only a change by the person takes the mark off, a wrong or short one does not", async () => {
  const { api, settle, isOwn } = setup();
  as("lotte");
  expect(await settle(own(api).changePassword("wrong", NEW))).toBeNull();
  expect(await settle(own(api).changePassword("old password", "short"))).toBeInstanceOf(Error);
  expect(await isOwn("lotte")).toBe(false);
  expect(await settle(own(api).changePassword("old password", NEW))).toBe(10 * MINUTE);
  expect(await isOwn("lotte")).toBe(true);
  as("admin");
  await settle(api.changeAccount("a3", { admin: false, servers: {}, password: NEW }));
  as("lotte");
  await settle(own(api).changePassword(NEW, "another long one"));
  expect(await isOwn("jonas")).toBe(false);
  as("admin");
  await settle(api.changeAccount("a5", { admin: true, servers: {}, password: NEW }));
  expect(await isOwn("lotte")).toBe(false);
});

test("the own password cannot be set as someone else, and the account from the setup has its own", async () => {
  const { api, settle, isOwn } = setup();
  as("admin");
  expect(await settle(api.changeAccount("a4", { admin: true, servers: {}, password: NEW }))).toMatchObject({ message: "Not your own account" });
  expect(await isOwn("admin")).toBe(true);

  localStorage.removeItem(KEY);
  const fresh = createSample().api;
  await settle(fresh.sendSetupCode(SAMPLE_SETUP_CODE));
  const done = await settle(fresh.finishSetup({ user: "boss", password: NEW, discordToken: "", eula: true, server: { name: "First", type: "Fabric", version: "26.4.1", memory: 2 } }));
  expect(done).toMatchObject({ account: { name: "boss", owner: true, ownPassword: true } });
});

test("a hand over to a marked admin is refused before the password is judged, and works after they changed it", async () => {
  const { api, hands, settle, owner } = setup();
  hands.expirePassword();
  for (const password of [NEW, "wrong", ""]) expect(await settle(api.handOver("a5", typed(password))), password).toBeInstanceOf(NotOwnPasswordError);
  // It counts as no password typed, and is no entry.
  expect(await api.session()).toMatchObject({ confirmedFor: 0 });
  expect((await api.activity({})).entries.filter((e) => e.kind === "handedOver")).toEqual([]);
  expect(await settle(api.handOver("a4", typed("wrong")))).toBeNull();
  // Whoever is not the owner hears nothing about it.
  for (const who of ["admin", "mira", "jonas"]) {
    as(who);
    for (const id of ["a4", "a5"]) expect(await settle(api.handOver(id, typed(NEW))), who).toMatchObject({ message: "Not allowed" });
  }
  expect(await owner()).toEqual(["owner"]);
  as("lotte");
  await settle(own(api).changePassword("old password", NEW));
  as("owner");
  expect(await settle(api.handOver("a5", typed(NEW)))).toBe(10 * MINUTE);
  expect(await owner()).toEqual(["lotte"]);
});

test("a password set between the question and the answer still stops the hand over", async () => {
  const { api, settle, owner } = setup();
  as("admin");
  await settle(api.addAccount({ name: "nils", password: NEW, admin: true, servers: {} }));
  as("nils");
  await settle(own(api).changePassword("old password", NEW));
  const { id } = (await api.accounts()).find((a) => a.name === "nils")!;
  // Sent first and through first, while the hand over is under way.
  as("admin");
  const set = api.changeAccount(id, { admin: true, servers: {}, password: NEW });
  await vi.advanceTimersByTimeAsync(200);
  as("owner");
  const over = api.handOver(id, typed(NEW)).catch((error: Error) => error);
  as("admin");
  await vi.advanceTimersByTimeAsync(200);
  await set;
  as("owner");
  expect(await settle(over)).toBeInstanceOf(NotOwnPasswordError);
  expect(await owner()).toEqual(["owner"]);
});

test("a password or removal still under way when the hand over goes through does not reach the new owner", async () => {
  const { api, settle, isOwn, owner } = setup();
  const over = api.handOver("a4", typed(NEW));
  await vi.advanceTimersByTimeAsync(200);
  // Sent while admin was only an admin.
  as("lotte", { ownPassword: true });
  const late = [api.changeAccount("a4", { admin: true, servers: {}, password: NEW }), api.removeAccount("a4")].map((work) => work.catch((error: Error) => error.message));
  as("owner");
  await vi.advanceTimersByTimeAsync(200);
  expect(await over).toBe(10 * MINUTE);
  as("lotte", { ownPassword: true });
  expect(await settle(Promise.all(late))).toEqual(["Not the owner's account", "Not the owner's account"]);
  expect(await owner()).toEqual(["admin"]);
  expect(await isOwn("admin")).toBe(true);
});

test("only the person and those who manage accounts get the mark", async () => {
  const { api, settle, listen } = setup();
  await settle(api.changeAccount("a3", { admin: false, servers: { survival: "helper" }, password: NEW }));
  const pages = { owner: listen("owner"), admin: listen("admin"), mira: listen("mira"), jonas: listen("jonas") };
  const told = () => Object.fromEntries(Object.entries(pages).map(([name, events]) => [name, events.splice(0).filter((e) => e.type === "accounts" || e.type === "password")]));
  // Each start says it again, so a page that was away knows it too.
  const mine = (own: boolean) => [{ type: "password", own }];
  expect(told()).toEqual({ owner: mine(true), admin: mine(true), mira: mine(true), jonas: mine(false) });

  as("jonas");
  expect(await api.session()).toMatchObject({ account: { ownPassword: false } });
  await expect(api.accounts()).rejects.toBeInstanceOf(MustChangePasswordError);
  as("mira");
  expect(await api.session()).toMatchObject({ account: { ownPassword: true } });
  await expect(api.accounts()).rejects.toThrow("Not allowed");
  as("admin");
  expect((await api.accounts()).filter((a) => !a.ownPassword).map((a) => a.name)).toEqual(["jonas", "lotte"]);

  // The list says who, the event does not. The person hears it with the answer.
  as("jonas");
  await settle(own(api).changePassword("old password", NEW));
  expect(told()).toEqual({ owner: [{ type: "accounts" }], admin: [{ type: "accounts" }], mira: [], jonas: [] });
  // Nothing about it changed.
  await settle(own(api).changePassword(NEW, "another long one"));
  expect(told()).toEqual({ owner: [], admin: [], mira: [], jonas: [] });
  as("admin");
  await settle(api.changeAccount("a3", { admin: false, servers: {}, password: NEW }));
  expect(told()).toEqual({ owner: [{ type: "accounts" }], admin: [{ type: "accounts" }], mira: [], jonas: [] });
});

test("a password set by someone else ends that person's sessions, and the next sign in tells them", async () => {
  const { api, settle, listen } = setup();
  const mira = listen("mira");
  as("admin");
  await settle(api.changeAccount("a2", { admin: false, servers: {}, password: NEW }));
  expect(mira.at(-1)).toEqual({ type: "ended" });
  expect(await settle(api.signIn("mira", NEW))).toMatchObject({ account: { name: "mira", ownPassword: false } });
});

test("a session keeps it over a reload, and one saved before it existed counts as own", async () => {
  const session = async (value?: string) => {
    if (value) localStorage.setItem(KEY, value);
    const now = await createSample().api.session();
    return now.status === "signedIn" && now.account.ownPassword;
  };
  const { api, settle } = setup();
  await settle(api.addAccount({ name: "nils", password: NEW, admin: true, servers: {} }));
  await settle(api.signIn("nils", NEW));
  expect(await session()).toBe(false);
  await settle(own(api).changePassword(NEW, "another long one"));
  expect(await session()).toBe(true);
  await settle(api.signIn("lotte", NEW));
  expect(await session()).toBe(false);
  await settle(own(api).changePassword(NEW, "another long one"));
  expect(await session()).toBe(true);

  for (const name of ["boss", "jonas", "owner", "admin"]) {
    expect(await session(name), name).toBe(true);
    expect(await session(JSON.stringify({ name, admin: true })), name).toBe(true);
    expect(await session(JSON.stringify({ name, admin: true, ownPassword: false })), name).toBe(false);
  }
});

test("the same password again is refused and clears nothing, a wrong current one is only wrong", async () => {
  const { api, settle, isOwn } = setup();
  as("lotte");
  expect(await settle(own(api).changePassword(NEW, NEW))).toBeInstanceOf(SamePasswordError);
  expect(await settle(own(api).changePassword(NEW, NEW))).toMatchObject({ code: "same" });
  expect(await isOwn("lotte")).toBe(false);
  // Else it would tell that a guess was right.
  expect(await settle(own(api).changePassword("wrong", "wrong but long"))).toBeNull();
  as("owner");
  expect(await settle(api.handOver("a5", typed(NEW)))).toMatchObject({ code: "notOwnPassword" });
});

test("with a password from someone else every call is refused, except session, the change and the sign out", async () => {
  const { api, settle } = setup();
  await settle(api.signIn("lotte", NEW));
  // For everyone, or over once there is an admin.
  const open = ["session", "signIn", "signInCode", "signOut", "changePassword", "connect", "face", "status", "map", "reportPage", "report", "invite", "requestJoin", "joinAnswer", "setupAccess", "sendSetupCode", "finishSetup"];
  const closed = (Object.keys(api) as (keyof typeof api)[]).filter((key) => !open.includes(key));
  expect(closed.length).toBeGreaterThan(40);
  for (const key of closed) {
    const call = api[key] as (...args: unknown[]) => Promise<unknown>;
    const answer = await settle(key === "addAccount" ? call({}) : call("survival", key === "saveSettings" || key === "startMaintenance" || key === "changeAccount" ? {} : "a"));
    expect(answer, key).toBeInstanceOf(MustChangePasswordError);
    expect(answer, key).toMatchObject({ code: "mustChangePassword" });
  }
  const events: ServerEvent[] = [];
  api.connect((event) => events.push(event));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(events).toEqual([{ type: "password", own: false }]);
  // A private map stays private, a public status page open.
  expect(await api.map("survival")).toBeNull();
  expect(await api.status("survival")).not.toBeNull();

  expect(await settle(own(api).changePassword(NEW, "another long one"))).toBe(10 * MINUTE);
  expect(await api.accounts()).toHaveLength(7);
  expect(await api.map("survival")).not.toBeNull();
  api.connect((event) => events.push(event));
  expect(events.at(-1)).toEqual({ type: "ready" });
  await settle(api.signIn("mira", NEW));
  as("lotte", { ownPassword: false });
  await api.signOut();
  expect(await api.session()).toEqual({ status: "signedOut" });
});

test("a live stream that is open when someone else sets the password says so and ends", async () => {
  const { api, hands } = setup();
  as("lotte", { ownPassword: true });
  const events: ServerEvent[] = [];
  api.connect((event) => events.push(event));
  expect(events.at(-1)).toEqual({ type: "ready" });
  events.length = 0;
  hands.swapPassword();
  hands.start("modded");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(events).toEqual([{ type: "password", own: false }]);
});

test("another tab with its own sample follows a change of the password", async () => {
  const { api, settle } = setup();
  const other = createSample().api;
  await settle(api.signIn("lotte", NEW));
  await expect(other.accounts()).rejects.toBeInstanceOf(MustChangePasswordError);
  await settle(own(api).changePassword(NEW, "another long one"));
  expect(await other.session()).toMatchObject({ account: { ownPassword: true } });
  expect(await other.accounts()).toHaveLength(7);
});
