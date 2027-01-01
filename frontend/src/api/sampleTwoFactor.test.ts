import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createSample } from "./sample";
import { createSampleDev } from "./sampleDev";

const MINUTE = 60_000;
const KEY = "specula-sample-session";
const as = (name: string) => localStorage.setItem(KEY, name);
const WRONG = { status: "wrong", clockOff: 0 };
const EXPIRED = { code: "expired" };
const IN = { status: "signedIn", account: { name: "finja", twoFactor: true } };
const RECOVERY = "abcd-efgh jklm-npqr";

beforeEach(() => {
  vi.useFakeTimers();
  as("");
});
afterEach(() => vi.useRealTimers());

const settle = async <T>(work: Promise<T>) => (await Promise.all([work.catch((error: Error) => error), vi.advanceTimersByTimeAsync(500)]))[0];
function setup() {
  const { api, hands } = createSample();
  const password = () => settle(api.signIn("finja", "long enough"));
  const code = (typed: string) => settle(api.signInCode(typed));
  const kinds = async () => (await api.activity({})).entries.map((entry) => entry.kind);
  return { api, hands, password, code, kinds };
}

test("the right password alone signs nobody in, with the code they are, and each code counts once", async () => {
  const { api, password, code } = setup();
  expect(await code("123456")).toMatchObject(EXPIRED);
  expect(await password()).toEqual({ status: "code", expiresIn: 5 * MINUTE });
  expect(await api.session()).toEqual({ status: "signedOut" });
  await expect(api.accounts()).rejects.toThrow();
  expect(await code("000000")).toEqual(WRONG);
  expect(await code("12 34-56")).toMatchObject(IN);
  // The ticket is used up, and so is the code.
  expect(await code("654321")).toMatchObject(EXPIRED);
  await api.signOut();
  await password();
  expect(await code("123456")).toEqual(WRONG);
  expect(await code(RECOVERY)).toMatchObject(IN);
  await api.signOut();
  await password();
  expect(await code(RECOVERY.toUpperCase())).toEqual(WRONG);
});

test("only finja has it on, and everyone else signs in as before", async () => {
  const { api } = setup();
  expect(await settle(api.signIn("owner", "long enough"))).toMatchObject({ status: "signedIn", account: { name: "owner" } });
  expect((await api.accounts()).filter((a) => a.twoFactor).map((a) => a.name)).toEqual(["finja"]);
});

test("five wrong codes end the step, then digits wait a minute that doubles, and a recovery code does not", async () => {
  const { api, password, code, kinds } = setup();
  await password();
  for (let i = 0; i < 5; i++) expect(await code("000000")).toEqual(WRONG);
  expect(await code("123456")).toMatchObject(EXPIRED);
  await password();
  expect(await code("123456")).toMatchObject({ code: "wait", waitFor: expect.closeTo(MINUTE, -4) });
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(await code("000000")).toEqual(WRONG);
  expect(await code("123456")).toMatchObject({ code: "wait", waitFor: expect.closeTo(2 * MINUTE, -4) });
  // A wrong recovery code costs no wait either.
  expect(await code(RECOVERY)).toMatchObject(IN);
  expect((await kinds()).slice(0, 3)).toEqual(["signIn", "recoveryCodeUsed", "codeMissing"]);
  await api.signOut();
  await password();
  expect(await code("123456")).toMatchObject(IN);
});

test("the step ends after 5 minutes, with a new password and when it is turned off, not when someone else signs in here", async () => {
  const { api, hands, password, code } = setup();
  await password();
  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  expect(await code("111111")).toMatchObject(EXPIRED);

  await password();
  as("finja");
  hands.switchTwoFactor();
  as("");
  expect(await code("111111")).toMatchObject(EXPIRED);
  as("finja");
  hands.switchTwoFactor();
  as("");

  await password();
  as("mira");
  expect(await code("111111")).toMatchObject(IN);

  as("owner");
  hands.saveSession("owner");
  await settle(api.signIn("finja", "long enough"));
  await settle(api.changeAccount("a7", { password: "another long one" }));
  expect(await code("111111")).toMatchObject(EXPIRED);
});

test("the dev tools turn it on and off for whoever is signed in, a reload keeps that, and their code step has 15 seconds or a clock that is off", async () => {
  as("admin");
  const { api, dev } = createSampleDev();
  expect(dev.switchTwoFactor()).toMatchObject({ account: { name: "admin", twoFactor: true } });
  expect(await createSample().api.session()).toMatchObject({ account: { name: "admin", twoFactor: true } });
  expect(dev.switchTwoFactor()).not.toHaveProperty("account.twoFactor");
  expect(await createSample().api.session()).not.toHaveProperty("account.twoFactor");
  expect(dev.waitForCode("soonOver")).toEqual({ name: "finja", status: "code", expiresIn: 15_000 });
  await vi.advanceTimersByTimeAsync(14_000);
  expect(await settle(api.signInCode("111111"))).toMatchObject(IN);
  dev.waitForCode("soonOver");
  await vi.advanceTimersByTimeAsync(15_000);
  expect(await settle(api.signInCode("222222"))).toMatchObject(EXPIRED);
  expect(dev.waitForCode("clockOff")).toEqual({ name: "finja", status: "code", expiresIn: 5 * MINUTE });
  expect(await settle(api.signInCode("000000"))).toEqual({ status: "wrong", clockOff: 2 * MINUTE });
  // Only that step.
  await settle(api.signIn("finja", "long enough"));
  expect(await settle(api.signInCode("000000"))).toEqual(WRONG);
});
