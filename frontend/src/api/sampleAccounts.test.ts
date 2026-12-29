import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ConfirmError } from "./confirm";
import { createSample } from "./sample";
import type { AccessChanges } from "./types";

const NEXT = "another long one";
const as = (name: string) => localStorage.setItem("specula-sample-session", JSON.stringify({ name, admin: true, typedAt: Date.now() }));

beforeEach(() => {
  vi.useFakeTimers();
  as("owner");
});
afterEach(() => vi.useRealTimers());

function setup() {
  const { api, hands } = createSample();
  const settle = async <T>(work: Promise<T>) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(500)]))[0];
  const one = async (id: string) => (await api.accounts()).find((a) => a.id === id)!;
  const change = (id: string, values: AccessChanges & { password?: string }) => settle(api.changeAccount(id, values));
  return { api, hands, settle, one, change };
}

test("a change touches only what was sent", async () => {
  const { one, change } = setup();
  await change("a2", { servers: JSON.parse('{"survival":"helper","gone":"moderator","constructor":"helper","__proto__":"helper"}') });
  expect(await one("a2")).toMatchObject({ admin: false });
  expect(Object.entries((await one("a2")).servers)).toEqual([["survival", "helper"], ["creative", "moderator"]]);
  await change("a2", { servers: { creative: null, modded: "helper" } });
  expect((await one("a2")).servers).toEqual({ survival: "helper", modded: "helper" });
  // They stay while someone is an admin, and can change meanwhile.
  await change("a2", { admin: true });
  expect(await one("a2")).toMatchObject({ admin: true, servers: { survival: "helper", modded: "helper" } });
  await change("a2", { servers: { modded: null } });
  await change("a2", { admin: false });
  expect(await one("a2")).toMatchObject({ admin: false, ownPassword: true, servers: { survival: "helper" } });
  expect(Object.keys((await one("a2")).servers)).toEqual(["survival"]);
});

test("a form with only a password brings back neither the roles nor the admin right that someone took meanwhile", async () => {
  const { api, one, change, settle } = setup();
  as("admin");
  await change("a2", { servers: { survival: null, creative: null } });
  await change("a5", { admin: false });
  as("owner");
  await change("a2", { password: NEXT });
  await change("a5", { password: NEXT });
  expect(await one("a2")).toMatchObject({ admin: false, ownPassword: false });
  expect((await one("a2")).servers).toEqual({});
  expect(await one("a5")).toMatchObject({ admin: false });
  // Also when they take it while the password is on the way.
  const taken = api.changeAccount("a3", { servers: { survival: null } });
  await settle(api.changeAccount("a3", { password: NEXT }));
  await taken;
  expect(await one("a3")).toMatchObject({ ownPassword: false, servers: {} });
  expect((await one("a3")).servers).toEqual({});
});

test("a role that was taken meanwhile is given again only with the password", async () => {
  const { api, hands, one, settle } = setup();
  hands.expirePassword();
  const keep = { servers: { creative: "moderator" } } as const;
  expect(await settle(api.changeAccount("a2", keep))).toBeUndefined();
  const taken = api.changeAccount("a2", { servers: { creative: null } });
  expect(await settle(api.changeAccount("a2", keep))).toBeInstanceOf(ConfirmError);
  await taken;
  expect((await one("a2")).servers).toEqual({ survival: "moderator" });
});

test("a change of nothing does not ask, and a wrong field is told before the question", async () => {
  const { api, hands, settle, change } = setup();
  hands.expirePassword();
  for (const values of [{}, { admin: false }, { servers: {} }, { servers: { survival: "moderator", modded: null, gone: "helper" } }] as AccessChanges[]) expect([values, await change("a2", values)]).toEqual([values, undefined]);
  const add = (name: string, password: string) => settle(api.addAccount({ name, password, admin: false, servers: {} }));
  expect(await add("MIRA", NEXT)).toMatchObject({ message: "MIRA exists already" });
  expect(await add("nils", "short")).toMatchObject({ message: "The password is too short" });
  expect(await add("nils", NEXT)).toBeInstanceOf(ConfirmError);
  expect(await change("a2", { password: "short" })).toMatchObject({ message: "The password is too short" });
  expect(await api.accounts()).toHaveLength(5);
});

test("an admin keeps the Minecraft name when only the password or a role changes", async () => {
  const { api, one, change } = setup();
  expect((await one("a4")).minecraftName).toBe("Nachtfalter");
  let told = 0;
  api.connect(({ type }) => type === "settings" && told++);
  await change("a4", { password: NEXT });
  await change("a4", { servers: { survival: "helper" } });
  expect([(await one("a4")).minecraftName, told]).toEqual(["Nachtfalter", 0]);
  await change("a4", { admin: false });
  expect((await one("a4")).minecraftName).toBeUndefined();
  expect(told).toBeGreaterThan(0);
});
