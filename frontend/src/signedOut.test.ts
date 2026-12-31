import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "./api";
import { accountNow, connect, readAgain, setSession, signIn, signOut, useStore } from "./store";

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

test("a sign out and a sign in tell the other tabs of this browser, a wrong password does not", async () => {
  const other = new BroadcastChannel("specula-session");
  const heard = vi.fn();
  other.onmessage = heard;
  await signOut();
  await vi.waitFor(() => expect(heard).toHaveBeenCalledOnce());
  expect(await signIn("jonas", "wrong")).toBe(false);
  expect(await signIn("jonas", "long enough")).toBe(true);
  expect(accountNow()?.name).toBe("jonas");
  await vi.waitFor(() => expect(heard).toHaveBeenCalledTimes(2));
  other.close();
});

test("live data is not taken up again when someone else is signed in by then", async () => {
  const live = vi.spyOn(api, "connect");
  connect()();
  expect(live).toHaveBeenCalledOnce();
  localStorage.setItem("specula-sample-session", "jonas");
  const stop = connect();
  await vi.waitFor(() => expect(accountNow()?.name).toBe("jonas"));
  await new Promise((resolve) => setTimeout(resolve));
  expect(live).toHaveBeenCalledOnce();
  stop();
});
