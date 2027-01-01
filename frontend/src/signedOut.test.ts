// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "./api";
import { typed } from "./api/testOwn";
import { accountNow, applyEvent, askWho, connect, giveUpOwner, readAgain, setSession, signIn, signOut, useStore } from "./store";

beforeEach(async () => {
  localStorage.setItem("specula-sample-session", "owner");
  dev!.reset();
  useStore.setState({ session: null, ended: false });
  await readAgain();
});
afterEach(() => vi.restoreAllMocks());

const as = async (name: string) => {
  localStorage.setItem("specula-sample-session", name);
  return api.session();
};
/** Answers to the question who is signed in, each one comes when told. */
function hold() {
  const waits: { resolve: (session: Awaited<ReturnType<typeof api.session>>) => void; reject: (error: Error) => void }[] = [];
  vi.spyOn(api, "session").mockImplementation(() => new Promise((resolve, reject) => void waits.push({ resolve, reject })));
  return waits;
}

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

test("giving up the owner role is seen here and told to the other tabs, a wrong password does neither", async () => {
  await api.giveOwner("a4", typed("long enough"));
  setSession(await as("admin"));
  const roles = () => [accountNow()?.name, accountNow()?.admin, accountNow()?.coOwner];
  const other = new BroadcastChannel("specula-session");
  const heard = vi.fn();
  other.onmessage = heard;
  expect(await giveUpOwner("a4", typed("wrong"))).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect([roles(), heard.mock.calls.length]).toEqual([["admin", true, true], 0]);
  expect(await giveUpOwner("a4", typed("long enough"))).toBeGreaterThan(0);
  expect(roles()).toEqual(["admin", true, undefined]);
  await vi.waitFor(() => expect(heard).toHaveBeenCalledOnce());
  other.close();
});

test("a role that was given up counts as that, also when nobody can be asked who is signed in", async () => {
  vi.spyOn(api, "giveUpOwner").mockResolvedValue(600_000);
  vi.spyOn(api, "session").mockRejectedValue(new Error("no connection"));
  expect(await giveUpOwner("a4", typed("long enough"))).toBe(600_000);
});

test("an ended session that comes before the answer to the own sign out is not told as one, a later one is", async () => {
  const told: boolean[] = [];
  const stop = useStore.subscribe((s) => void told.push(s.ended));
  const real = api.signOut;
  vi.spyOn(api, "signOut").mockImplementationOnce(async () => {
    applyEvent({ type: "ended" });
    await real();
  });
  await signOut();
  stop();
  expect(useStore.getState().session?.status).toBe("signedOut");
  expect(told).not.toContain(true);
  // One that failed leaves nothing behind.
  setSession(await as("owner"));
  vi.spyOn(api, "signOut").mockRejectedValueOnce(new Error("no connection"));
  await expect(signOut()).rejects.toThrow();
  applyEvent({ type: "ended" });
  expect(useStore.getState().ended).toBe(true);
});

test("live data is not taken up again when someone else is signed in by then", async () => {
  const live = vi.spyOn(api, "connect");
  // Only this test connects as mira: for an account that had live data before, it asks first.
  setSession(await as("mira"));
  connect()();
  expect(live).toHaveBeenCalledOnce();
  localStorage.setItem("specula-sample-session", "jonas");
  const stop = connect();
  await vi.waitFor(() => expect(accountNow()?.name).toBe("jonas"));
  await new Promise((resolve) => setTimeout(resolve));
  expect(live).toHaveBeenCalledOnce();
  stop();
});

test.each([[0, 1], [1, 0]])("the newest of two questions wins when answer %i comes first", async (...order) => {
  const sessions = [await as("owner"), await as("jonas")];
  const waits = hold();
  const both = [readAgain(), readAgain()];
  for (const n of order) {
    waits[n].resolve(sessions[n]);
    await both[n];
  }
  expect(accountNow()?.name).toBe("jonas");
});

test("signed out for the older question, signed in for the newer one: the pages stay, without the line about an ended session", async () => {
  const [none, jonas] = [await as(""), await as("jonas")];
  const waits = hold();
  const both = [readAgain(), readAgain()];
  waits[0].resolve(none);
  await both[0];
  expect(useStore.getState().ended).toBe(true);
  waits[1].resolve(jonas);
  await both[1];
  expect(accountNow()?.name).toBe("jonas");
  expect(useStore.getState().ended).toBe(false);
});

test.each([
  ["an own new password", () => applyEvent({ type: "password", own: true })],
  ["a hand over", () => applyEvent({ type: "owner", id: "a2" })],
  ["an ended session", () => applyEvent({ type: "ended" })],
  ["a sign out", () => signOut()],
  ["a sign in", () => signIn("mira", "long enough")],
])("answers to questions from before %s do not count, also after one that did", async (_, news) => {
  const owner = await as("owner");
  const waits = hold();
  const all = [readAgain(), readAgain(), readAgain()];
  waits[0].resolve(owner);
  expect(await all[0]).toBe(true);
  await news();
  const { session } = useStore.getState();
  waits[1].resolve(owner);
  waits[2].resolve(owner);
  expect(await Promise.all(all)).toEqual([true, false, false]);
  expect(useStore.getState().session).toBe(session);
});

test("a question that fails takes nothing from the one before it", async () => {
  const jonas = await as("jonas");
  const waits = hold();
  const both = [readAgain(), readAgain()];
  waits[1].reject(new Error("no connection"));
  await expect(both[1]).rejects.toThrow();
  waits[0].resolve(jonas);
  await both[0];
  expect(accountNow()?.name).toBe("jonas");
});

test("live data does not ask a second time when a newer question has its answer", async () => {
  connect()();
  const owner = await as("owner");
  const live = vi.spyOn(api, "connect");
  const waits = hold();
  const stop = connect();
  const newer = readAgain();
  waits[1].resolve(owner);
  await newer;
  waits[0].resolve(owner);
  await vi.waitFor(() => expect(live).toHaveBeenCalledOnce());
  expect(waits).toHaveLength(2);
  stop();
});

/** Another tab of this browser says that someone signed in or out. */
const tell = () => {
  const other = new BroadcastChannel("specula-session");
  other.postMessage(null);
  other.close();
};

test("what another tab told is asked until an answer counts, however much news comes meanwhile", async () => {
  const jonas = await as("jonas");
  const waits = hold();
  tell();
  for (const n of [0, 1]) {
    await vi.waitFor(() => expect(waits).toHaveLength(n + 1));
    applyEvent({ type: "owner", id: "a2" });
    waits[n].resolve(jonas);
  }
  await vi.waitFor(() => expect(waits).toHaveLength(3));
  waits[2].resolve(jonas);
  await vi.waitFor(() => expect(accountNow()?.name).toBe("jonas"));
});

test("a page that still asks its first question hears another tab too", async () => {
  const [owner, jonas] = [await as("owner"), await as("jonas")];
  useStore.setState({ session: null });
  const waits = hold();
  const first = readAgain();
  tell();
  await vi.waitFor(() => expect(waits).toHaveLength(2));
  waits[1].resolve(jonas);
  await vi.waitFor(() => expect(accountNow()?.name).toBe("jonas"));
  waits[0].resolve(owner);
  await first;
  expect(accountNow()?.name).toBe("jonas");
});

test.each([["comes later", false], ["fails", true]])("an answer from before another tab told something never counts, also when the question after it %s", async (_, fails) => {
  const [owner, jonas] = [await as("owner"), await as("jonas")];
  useStore.setState({ session: null });
  const waits = hold();
  const first = askWho();
  tell();
  await vi.waitFor(() => expect(waits).toHaveLength(2));
  waits[0].resolve(owner);
  await new Promise((resolve) => setTimeout(resolve));
  expect(useStore.getState().session).toBeNull();
  if (fails) {
    waits[1].reject(new Error("no connection"));
    await vi.waitFor(() => expect(waits).toHaveLength(3));
  }
  waits.at(-1)!.resolve(jonas);
  await first;
  expect(accountNow()?.name).toBe("jonas");
});

test("many messages of other tabs ask once each, in whatever order the answers come", async () => {
  const jonas = await as("jonas");
  const waits = hold();
  for (let n = 1; n <= 10; n++) {
    tell();
    await vi.waitFor(() => expect(waits).toHaveLength(n));
  }
  for (const wait of waits) {
    wait.resolve(jonas);
    await new Promise((resolve) => setTimeout(resolve));
  }
  expect(accountNow()?.name).toBe("jonas");
  expect(waits).toHaveLength(10);
});

test("the sign in page does not ask when another tab tells something, and nothing typed there is lost", async () => {
  await signOut();
  const waits = hold();
  tell();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(waits).toHaveLength(0);
});

test("a hand over leaves the last main owner as another owner, and makes whoever got it the only thing they are", async () => {
  const roles = () => [accountNow()?.admin, accountNow()?.owner, accountNow()?.coOwner];
  // Every start of the live data says who it is.
  applyEvent({ type: "owner", id: "a1" });
  expect(roles()).toEqual([true, true, undefined]);
  applyEvent({ type: "owner", id: "a4" });
  expect(roles()).toEqual([true, undefined, true]);
  // One between others changes nothing here, and then it comes back.
  applyEvent({ type: "owner", id: "a5" });
  expect(roles()).toEqual([true, undefined, true]);
  applyEvent({ type: "owner", id: "a1" });
  expect(roles()).toEqual([true, true, undefined]);
  // An overall admin stays one, and is the main owner when it is them.
  setSession(await as("admin"));
  applyEvent({ type: "owner", id: "a5" });
  expect(roles()).toEqual([true, undefined, undefined]);
  applyEvent({ type: "owner", id: "a4" });
  expect(roles()).toEqual([true, true, undefined]);
});
