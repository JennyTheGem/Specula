import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createSample } from "./sample";
import { own, typed } from "./testOwn";
import type { ServerEvent } from "./types";

const MINUTE = 60_000;
const as = (name: string) => localStorage.setItem("specula-sample-session", name);

beforeEach(() => {
  vi.useFakeTimers();
  as("admin");
});
afterEach(() => vi.useRealTimers());

function setup() {
  const { api, hands } = createSample();
  const settle = async <T>(work: Promise<T>) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(500)]))[0];
  const listen = () => {
    const events: ServerEvent["type"][] = [];
    api.connect(({ type }) => events.push(type));
    return () => events.filter((type) => type === "sessions" || type === "ended");
  };
  const ids = async () => (await api.sessions()).map((s) => s.id);
  return { api, hands, settle, listen, ids };
}

test("everyone sees only the own sessions, this one first, then the last used", async () => {
  const { api } = setup();
  const seen = new Map<string, string[]>();
  for (const name of ["admin", "mira", "jonas"]) {
    as(name);
    const all = await api.sessions();
    expect(all.map((s) => s.current), name).toEqual(all.map((_, i) => i === 0));
    const used = all.map((s) => s.usedAt);
    expect(used, name).toEqual(used.toSorted((a, b) => b - a));
    seen.set(name, all.slice(1).map((s) => s.id));
  }
  expect([...seen.values()].map((s) => s.length)).toEqual([3, 1, 0]);
  expect(new Set([...seen.values()].flat()).size).toBe(4);
  as("");
  await expect(api.sessions()).rejects.toThrow("signedOut");
});

test("one of the own ends at once, anything else is an error and ends nothing", async () => {
  const { api, listen, ids } = setup();
  as("mira");
  const [, foreign] = await ids();
  as("admin");
  const events = listen();
  const [current, first, ...rest] = await ids();
  await api.endSession(first);
  expect(await ids()).toEqual([current, ...rest]);
  for (const id of [first, foreign, current, "constructor", ""]) await expect(api.endSession(id), id).rejects.toThrow("not there");
  expect(events()).toEqual(["sessions"]);
  as("mira");
  expect(await ids()).toContain(foreign);
});

test("ending all others keeps this one and other people's", async () => {
  const { api, ids } = setup();
  await api.endOtherSessions();
  expect(await ids()).toHaveLength(1);
  as("mira");
  expect(await ids()).toHaveLength(2);
});

test("a new password ends the others, counts as typed, and keeps when this session began", async () => {
  const { api, listen, settle, ids } = setup();
  const events = listen();
  const [{ signedInAt }] = await api.sessions();
  expect(await settle(own(api).changePassword("wrong", "long enough"))).toBeNull();
  expect(await settle(own(api).changePassword("", "long enough"))).toBeNull();
  expect(await settle(own(api).changePassword("old password", "short"))).toMatchObject({ message: "invalid" });
  expect(await ids()).toHaveLength(4);
  expect(events()).toEqual([]);
  // The question for the password would be a second one.
  expect(await settle(own(api).changePassword("old password", "long enough"))).toBe(10 * MINUTE);
  expect(events()).toEqual(["sessions"]);
  expect(await api.sessions()).toMatchObject([{ current: true, signedInAt }]);
  expect(await api.session()).toMatchObject({ status: "signedIn", confirmedFor: 10 * MINUTE - 100 });
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(/old password|long enough/);
});

test("a password change that is under way is over with its session", async () => {
  const { api, hands, settle, ids } = setup();
  const late = api.changePassword("a4", typed("old password"), "long enough");
  hands.endSession();
  expect(await settle(late)).toBeInstanceOf(Error);
  as("mira");
  expect(await ids()).toHaveLength(2);
  const other = api.changePassword("a2", typed("old password"), "long enough");
  as("admin");
  expect(await settle(other)).toMatchObject({ code: "otherAccount" });
  expect(await ids()).toHaveLength(4);
});

test("a form of someone else is refused before its password counts, also when they come while it is under way", async () => {
  const { api, settle } = setup();
  const signIn = (name: string, coOwner = false) => as(JSON.stringify({ name, admin: true, coOwner, typedAt: 0 }));
  const forms = (password: string) => [() => api.confirmPassword("a4", typed(password)), () => api.changePassword("a4", typed(password), "another long one"), () => api.giveUpOwner("a4", typed(password))];
  for (const form of forms("long enough")) {
    signIn("admin", true);
    const late = form();
    signIn("owner2", true);
    expect(await settle(late)).toMatchObject({ code: "otherAccount" });
  }
  // More often than wrong tries end a session.
  for (let i = 0; i < 21; i++) for (const form of forms("wrong")) expect(await settle(form())).toMatchObject({ code: "otherAccount" });
  const session = await api.session();
  expect(session).toMatchObject({ status: "signedIn", confirmedFor: 0, account: { name: "owner2", coOwner: true } });
  expect((await api.activity({})).entries.filter(({ kind }) => kind === "passwordWrong" || kind === "passwordChanged" || kind === "ownerGivenUp").filter(({ by }) => typeof by === "object" && by.name === "owner2")).toEqual([]);
});

test("a new sign in is told to that account alone, and so is the end of a session", async () => {
  const { api, hands, listen, ids } = setup();
  const admin = listen();
  as("mira");
  const mira = listen();
  hands.addSession();
  expect(await ids()).toHaveLength(3);
  expect([admin(), mira()]).toEqual([[], ["sessions"]]);
  hands.endSession();
  expect([admin(), mira()]).toEqual([[], ["sessions", "ended"]]);
  expect(await api.session()).toEqual({ status: "signedOut" });
});

test("live data ends with its session: another sign in, or an end from elsewhere", async () => {
  const { api, hands, settle } = setup();
  const old = vi.fn();
  const hear = () => {
    let heard = 0;
    api.connect(() => heard++);
    return () => {
      const before = heard;
      hands.log("survival", { level: "info", message: "Hello", time: "", source: "test" });
      return heard - before;
    };
  };
  const first = hear();
  expect(first()).toBe(1);
  api.connect(({ type }) => old(type));
  await settle(api.signIn("mira", "right password"));
  expect(old).toHaveBeenLastCalledWith("ended");
  expect(first()).toBe(0);
  await settle(api.signIn("admin", "right password"));
  const second = hear();
  expect(second()).toBe(1);
  hands.endSession();
  as("admin");
  expect(second()).toBe(0);
});

test("a changed or removed account loses all its sessions", async () => {
  const { api, hands, listen, settle, ids } = setup();
  as("mira");
  const mira = listen();
  as("admin");
  await settle(own(api).confirmPassword("long enough"));
  await settle(api.changeAccount("a2", { password: "set by an admin" }));
  expect(mira()).toEqual(["ended"]);
  as("mira");
  await settle(own(api).changePassword("set by an admin", "long enough"));
  expect(await ids()).toHaveLength(1);

  hands.addSession();
  const again = listen();
  as("admin");
  await settle(api.removeAccount("a2"));
  expect(again()).toEqual(["ended"]);
  as("mira");
  for (const work of [() => api.sessions(), () => api.endSession("s1"), () => api.endOtherSessions(), () => own(api).changePassword("old password", "long enough")]) await expect(work()).rejects.toThrow("signedOut");
});
