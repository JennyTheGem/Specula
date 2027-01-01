import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createSample } from "./sample";
import { typed } from "./testOwn";
import type { Api, Typed } from "./types";

const KEY = "specula-sample-session";
const MINUTE = 60_000;
const as = (name: string, twoFactor: boolean) => localStorage.setItem(KEY, JSON.stringify({ name, admin: true, twoFactor, typedAt: 0 }));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const settle = async <T>(work: Promise<T>) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(500)]))[0];

/** Every call that takes the password, and who sends it. */
const QUESTIONS: [name: string, who: string, ask: (api: Api, answer: Typed) => Promise<number | null>][] = [
  ["confirm", "admin", (api, answer) => api.confirmPassword("a4", answer)],
  ["a new password", "admin", (api, answer) => api.changePassword("a4", answer, "another long one")],
  ["hand over", "owner", (api, answer) => api.handOver("a4", answer)],
  ["give", "owner", (api, answer) => api.giveOwner("a4", answer)],
  ["take", "owner", (api, answer) => api.takeOwner("a7", answer)],
  ["give up", "finja", (api, answer) => api.giveUpOwner("a7", answer)],
];

test.each(QUESTIONS)("%s needs the code too with two-factor on, and nothing else without it", async (_, who, ask) => {
  const { api, hands } = createSample();
  as(who, true);
  const before = JSON.stringify((await api.accounts()).map(({ id, owner, coOwner }) => [id, owner, coOwner]));
  for (const [password, code] of [["long enough", null], ["long enough", "000000"], ["wrong", "123456"], ["long enough", "12345"]] as const) expect(await settle(ask(api, typed(password, code))), `${password} ${code}`).toBeNull();
  expect(JSON.stringify((await api.accounts()).map(({ id, owner, coOwner }) => [id, owner, coOwner]))).toBe(before);
  // Not used up by the wrong password.
  expect(await settle(ask(api, typed("long enough", "123 456")))).toBe(10 * MINUTE);
  hands.end();

  const without = createSample();
  as(who, false);
  expect(await settle(ask(without.api, typed("wrong")))).toBeNull();
  expect(await settle(ask(without.api, typed("long enough")))).toBe(10 * MINUTE);
});

test("a code counts once in a question too, also for the sign in after it, and wrong digits wait while a recovery code does not", async () => {
  const { api } = createSample();
  as("admin", true);
  const confirm = (code: string, password = "long enough") => settle(api.confirmPassword("a4", typed(password, code)));
  expect(await confirm("123456")).toBe(10 * MINUTE);
  expect(await confirm("123456")).toBeNull();
  for (let i = 0; i < 4; i++) expect(await confirm("000000")).toBeNull();
  expect(await confirm("222222")).toMatchObject({ code: "wait", waitFor: expect.closeTo(MINUTE, -4) });
  expect(await confirm("ABCD-EFGH-JKLM-NPQR", "wrong")).toBeNull();
  expect(await confirm("ABCD-EFGH-JKLM-NPQR")).toBe(10 * MINUTE);
  expect(await confirm("222222")).toBe(10 * MINUTE);
  expect((await api.activity({})).entries.map(({ kind }) => kind)).toContain("recoveryCodeUsed");
  await api.signOut();
  await settle(api.signIn("admin", "long enough"));
  expect(await settle(api.signInCode("222222"))).toEqual({ status: "wrong", clockOff: 0 });
});
