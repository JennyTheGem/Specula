import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createSample } from "./sample";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);
const settle = async <T>(work: Promise<T>) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(1000)]))[0];
const justSignedIn = (name: string) => as(JSON.stringify({ name, admin: true, typedAt: Date.now() }));

beforeEach(() => {
  vi.useFakeTimers();
  as("admin");
});
afterEach(() => {
  vi.useRealTimers();
});

test("a name belongs to one account, in any letter case, and is free again after a removal", async () => {
  const { api } = createSample();
  for (const name of ["Kupferkessel", "KUPFERKESSEL"]) expect(await settle(api.setMinecraftName(name))).toBe(false);
  // The own name in another case is no conflict.
  expect(await settle(api.setMinecraftName("NACHTFALTER"))).toBe(true);
  as("owner");
  expect(await settle(api.setMinecraftName("nachtfalter"))).toBe(false);
  expect(await settle(api.setMinecraftName(null))).toBe(true);
  as("admin");
  expect(await settle(api.setMinecraftName("kupferkessel"))).toBe(true);
});

test("moderators, helpers and strangers set no name, and made up ones are refused", async () => {
  const { api } = createSample();
  for (const name of ["mira", "jonas", ""]) {
    as(name);
    expect(await settle(api.setMinecraftName("Birkenrinde")), name).toBeInstanceOf(Error);
    expect(await settle(api.setMinecraftName(null)), name).toBeInstanceOf(Error);
  }
  as("admin");
  for (const wrong of ["@a", "a b", "ab", "", "a".repeat(17), 5, undefined, ["Mossfox"], "Mossfox\n"]) expect(await settle(api.setMinecraftName(wrong as never)), String(wrong)).toBeInstanceOf(Error);
  // Signed out before the answer.
  const late = api.setMinecraftName("Birkenrinde");
  as("");
  expect(await settle(late)).toBeInstanceOf(Error);
  as("admin");
  expect((await api.accounts()).map(({ minecraftName }) => minecraftName)).toEqual(["Kupferkessel", undefined, undefined, "Nachtfalter", undefined, undefined, undefined]);
});

test("only the own pages hear the name, and a reload keeps it", async () => {
  const { api } = createSample();
  const heard: Record<string, unknown[]> = { admin: [], owner: [], mira: [] };
  const stops = Object.keys(heard).map((name) => {
    as(name);
    return api.connect((event) => event.type === "minecraftName" && heard[name].push(event.name));
  });
  as("admin");
  await settle(api.setMinecraftName("Birkenrinde"));
  expect(heard).toEqual({ admin: ["Nachtfalter", "Birkenrinde"], owner: ["Kupferkessel"], mira: [] });
  expect(await createSample().api.session()).toMatchObject({ account: { name: "admin", minecraftName: "Birkenrinde" } });
  await settle(api.setMinecraftName(null));
  expect((await createSample().api.session() as { account: object }).account).toMatchObject({ minecraftName: undefined });
  stops.forEach((stop) => stop());
});

test("a reload gives no name to two accounts", async () => {
  const { api } = createSample();
  await settle(api.setMinecraftName(null));
  as("nils");
  await settle(api.setMinecraftName("Nachtfalter"));
  // The first accounts are back as they were, the own name stays.
  const again = createSample().api;
  await again.session();
  expect((await again.accounts()).map(({ name, minecraftName }) => [name, minecraftName])).toEqual([["owner", "Kupferkessel"], ["mira", undefined], ["jonas", undefined], ["admin", undefined], ["lotte", undefined], ["nora", undefined], ["finja", undefined], ["nils", "Nachtfalter"]]);
});

test("someone who loses the admin role while the answer waits sets no name", async () => {
  justSignedIn("owner");
  const { api } = createSample();
  const demoted = api.changeAccount("a4", { admin: false, servers: { survival: "helper" } });
  await vi.advanceTimersByTimeAsync(100);
  as("admin");
  const late = api.setMinecraftName("Birkenrinde").catch((error: Error) => error);
  justSignedIn("owner");
  await vi.advanceTimersByTimeAsync(300);
  await demoted;
  as("admin");
  await vi.advanceTimersByTimeAsync(200);
  expect(await late).toEqual(new Error("Not allowed"));
});
