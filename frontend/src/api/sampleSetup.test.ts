import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createSampleApi } from "./sample";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";

const VALUES = { user: "owner", password: "long enough", discordToken: "", eula: true, server: { name: "First", type: "Fabric" as const, version: "26.4.1", memory: 2 } };

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

const settle = async <T>(work: Promise<T>) => (await Promise.all([work.catch((error: Error) => error.message), vi.advanceTimersByTimeAsync(1000)]))[0];

test("without the code there is no setup and no way around it", async () => {
  const api = createSampleApi();
  expect(await api.setupAccess()).toEqual({ accepted: false, waitFor: 0 });
  expect(await settle(api.setupInfo())).toContain("code is missing");
  expect(await settle(api.finishSetup(VALUES))).toContain("code is missing");
  expect(await settle(api.signIn("admin", "long enough"))).toBeNull();
  await api.signOut();
  expect(await api.session()).toEqual({ status: "setup" });
});

test("a right code counts in any spelling, survives a reload and works for one setup", async () => {
  expect(await settle(createSampleApi().sendSetupCode(` ${SAMPLE_SETUP_CODE.toLowerCase().replace("-", " ")} `))).toEqual({ accepted: true, waitFor: 0 });
  const api = createSampleApi();
  expect(await api.setupAccess()).toEqual({ accepted: true, waitFor: 0 });
  expect(await settle(api.setupInfo())).toHaveProperty("versions");
  expect(await settle(api.finishSetup(VALUES))).toMatchObject({ status: "signedIn", account: { name: "owner" } });

  expect(await settle(api.sendSetupCode(SAMPLE_SETUP_CODE))).toBe("Already set up");
  expect(await settle(api.finishSetup(VALUES))).toBe("Already set up");
  // What was accepted does not open another setup.
  localStorage.removeItem("specula-sample-session");
  expect(await settle(api.finishSetup(VALUES))).toContain("code is missing");
});

test("five wrong codes at once make everyone wait, a reload too, then it goes on", async () => {
  const api = createSampleApi();
  for (let i = 0; i < 4; i++) expect(await settle(api.sendSetupCode("K7QM-3XWQ"))).toEqual({ accepted: false, waitFor: 0 });
  const [fifth, sixth] = (await settle(Promise.all([api.sendSetupCode(""), api.sendSetupCode(SAMPLE_SETUP_CODE)]))) as { accepted: boolean; waitFor: number }[];
  expect(fifth).toEqual({ accepted: false, waitFor: 60_000 });
  expect(sixth.accepted).toBe(false);

  const reloaded = createSampleApi();
  expect((await reloaded.setupAccess()).waitFor).toBeGreaterThan(50_000);
  expect(await settle(reloaded.sendSetupCode(SAMPLE_SETUP_CODE))).toMatchObject({ accepted: false });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await settle(reloaded.sendSetupCode("nope"))).toEqual({ accepted: false, waitFor: 0 });
  expect(await settle(reloaded.sendSetupCode(SAMPLE_SETUP_CODE))).toEqual({ accepted: true, waitFor: 0 });
});

test("a saved wait that makes no sense locks nobody out", async () => {
  for (const saved of ["null", "{", JSON.stringify({ until: 9e15, wrong: "x", accepted: "yes" })]) {
    localStorage.setItem("specula-sample-setup", saved);
    expect(await createSampleApi().setupAccess()).toEqual({ accepted: false, waitFor: 0 });
  }
});
