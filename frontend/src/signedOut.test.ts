import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "./api";
import { accountNow, readAgain, setSession, useStore } from "./store";

beforeEach(async () => {
  localStorage.setItem("specula-sample-session", "owner");
  dev!.reset();
  useStore.setState({ session: null, ended: false });
  await readAgain();
});
afterEach(() => vi.restoreAllMocks());

test("a call that finds the session gone leads to the sign in page, which says so", async () => {
  localStorage.setItem("specula-sample-session", "");
  await expect(api.sessions()).rejects.toMatchObject({ code: "signedOut" });
  expect(useStore.getState()).toMatchObject({ session: { status: "signedOut" }, ended: true });
});

test("whoever signed in meanwhile stays, however late the old answer comes", async () => {
  localStorage.setItem("specula-sample-session", "");
  const late = api.sessions();
  localStorage.setItem("specula-sample-session", "mira");
  setSession(await api.session());
  await expect(late).rejects.toMatchObject({ code: "signedOut" });
  expect(accountNow()?.name).toBe("mira");
  expect(useStore.getState().ended).toBe(false);
});

test("the question about the session never starts another one, and nobody is signed out without an answer", async () => {
  const session = vi.spyOn(api, "session");
  session.mockRejectedValue(new Error("no connection"));
  localStorage.setItem("specula-sample-session", "");
  await expect(api.sessions()).rejects.toMatchObject({ code: "signedOut" });
  expect(session).toHaveBeenCalledOnce();
  expect(accountNow()?.name).toBe("owner");
});

test("the sign in page still says so after several calls at once, and after a late one", async () => {
  localStorage.setItem("specula-sample-session", "");
  await Promise.allSettled([api.sessions(), api.accounts(), api.sessions()]);
  expect(useStore.getState()).toMatchObject({ session: { status: "signedOut" }, ended: true });
  await api.sessions().catch(() => {});
  await readAgain();
  expect(useStore.getState().ended).toBe(true);
});
