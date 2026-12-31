import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { instant } from "./actions";
import App from "./App";
import { api, dev, type ServerEvent } from "./api";
import i18n from "./i18n";
import { accountNow, reconnect, useStore } from "./store";

const LINE = "No live data right now. What you see can be old.";
let sends: ((event: ServerEvent) => void)[];

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], real: [], loaded: false, lost: false, connecting: false });
  localStorage.setItem("specula-sample-session", "admin");
  // The first connection is real, the ones after it answer when told.
  sends = [];
  const real = api.connect.bind(api);
  vi.spyOn(api, "connect").mockImplementation((onEvent) => (sends.push(onEvent) === 1 ? real(onEvent) : () => {}));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(path: string) {
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />);
  await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));
}
const again = () => screen.getByRole("button", { name: "Try again" });
/** Before the live data is taken up again it asks who is signed in. */
const asked = () => act(async () => {});

// First: the fake clock below stops the animation frames for good.
test("on the map the focus goes to its title when the line leaves", async () => {
  await open("/servers/survival/map");
  act(() => sends[0]({ type: "lost" }));
  again().focus();
  act(() => useStore.setState({ lost: false }));
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "World map", level: 1 })));
});

test("one line says that no live data comes, on any page, and what was typed is still there after it connected again", async () => {
  await open("/servers/survival/settings");
  const name = await screen.findByLabelText<HTMLInputElement>("Name");
  fireEvent.change(name, { target: { value: "Half typed" } });
  act(() => sends[0]({ type: "lost" }));
  screen.getByText(LINE);
  fireEvent.click(again());
  fireEvent.click(again());
  await asked();
  expect(sends).toHaveLength(2);
  expect(again().getAttribute("aria-busy")).toBe("true");
  const { real: servers, logs } = useStore.getState();
  const survival = servers.find(({ id }) => id === "survival")!;
  // Only this one is left, and it has new data.
  act(() => {
    sends[1]({ type: "server", server: { ...survival, name: "Survival two" } });
    sends[1]({ type: "log", serverId: "survival", lines: logs.survival.slice(0, 3) });
  });
  expect(useStore.getState().real).toBe(servers);
  act(() => sends[1]({ type: "ready" }));
  expect(screen.queryByText(LINE)).toBeNull();
  expect(useStore.getState().servers.map((s) => s.name)).toEqual(["Survival two"]);
  expect(useStore.getState().logs.survival).toHaveLength(3);
  expect(screen.getByLabelText("Name")).toBe(name);
  expect(name.value).toBe("Half typed");
});

test("it connects again by itself after a while, and keeps trying", async () => {
  await open("/settings");
  vi.useFakeTimers();
  act(() => sends[0]({ type: "lost" }));
  for (const count of [2, 3]) {
    await act(() => vi.advanceTimersByTimeAsync(14_000));
    expect(sends).toHaveLength(count - 1);
    await act(() => vi.advanceTimersByTimeAsync(1500));
    expect(sends).toHaveLength(count);
    act(() => sends[count - 1]({ type: "lost" }));
    expect(again().getAttribute("aria-busy")).not.toBe("true");
  }
});

test("a tab nobody looks at lets go of its live data after 10 seconds, and takes it up again without the line and with what was typed", async () => {
  await open("/servers/survival/settings");
  const name = await screen.findByLabelText<HTMLInputElement>("Name");
  fireEvent.change(name, { target: { value: "Half typed" } });
  const { real: servers, logs } = useStore.getState();
  const stop = vi.fn();
  vi.mocked(api.connect).mockImplementation((onEvent) => {
    sends.push(onEvent);
    return stop;
  });
  act(() => reconnect());
  await asked();
  const resend = (to: number) => act(() => [...servers.map((server) => ({ type: "server", server }) as const), { type: "log", serverId: "survival", lines: logs.survival } as const, { type: "ready" } as const].forEach((event) => sends[to](event)));
  resend(1);
  const hidden = vi.spyOn(document, "hidden", "get");
  const look = (away: boolean) => {
    hidden.mockReturnValue(away);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
  };
  vi.useFakeTimers();
  // A short look elsewhere changes nothing.
  look(true);
  await act(() => vi.advanceTimersByTimeAsync(9000));
  look(false);
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  expect(stop).not.toHaveBeenCalled();
  look(true);
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(stop).toHaveBeenCalledOnce();
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(sends).toHaveLength(2);
  look(false);
  look(false);
  await asked();
  expect(sends).toHaveLength(3);
  expect(screen.queryByText(LINE)).toBeNull();
  resend(2);
  expect(screen.queryByText(LINE)).toBeNull();
  expect(useStore.getState().logs.survival).toHaveLength(logs.survival.length);
  expect(screen.getByLabelText("Name")).toBe(name);
  expect(name.value).toBe("Half typed");
  // Signed out while nobody looks: looking again connects nobody.
  look(true);
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  cleanup();
  look(false);
  await asked();
  expect(sends).toHaveLength(3);
});

test.each([true, false])("someone else signed in while a tab had no live data: it is theirs now, and nothing of the last account stays. It was complete before: %s", async (loaded) => {
  await open("/activity");
  await screen.findAllByText(/Signed in/);
  act(() => useStore.setState({ loaded }));
  localStorage.setItem("specula-sample-session", "jonas");
  act(() => reconnect());
  await asked();
  expect(accountNow()?.name).toBe("jonas");
  expect(useStore.getState()).toMatchObject({ servers: [], logs: {}, loaded: false });
  expect(screen.queryByText(/Signed in/)).toBeNull();
  // One stream for the new account, none that would have come as the old one.
  expect(sends).toHaveLength(2);
});

test("a tab that hears nothing leaves with the sign out in another tab, also while nobody looks at it", async () => {
  await open("/activity");
  await screen.findAllByText(/Signed in/);
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  localStorage.setItem("specula-sample-session", "");
  const other = new BroadcastChannel("specula-session");
  other.postMessage(null);
  await screen.findByRole("button", { name: "Sign in" });
  other.close();
  expect(screen.queryByText(/Signed in/)).toBeNull();
  expect(useStore.getState()).toMatchObject({ session: { status: "signedOut" }, servers: [], ended: true });
});

test("without an answer about who is signed in there is no live data, and the line says so", async () => {
  await open("/settings");
  vi.spyOn(api, "session").mockRejectedValue(new Error("no connection"));
  act(() => reconnect());
  await asked();
  screen.getByText(LINE);
  expect(sends).toHaveLength(1);
});

test("an own new password takes up the live data again at once: the session has a new cookie, and the old one ends its stream", async () => {
  await open("/account");
  fireEvent.click(await screen.findByRole("button", { name: "Change password" }));
  fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "long enough" } });
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: "another long one" } });
  const { changePassword } = api;
  vi.spyOn(api, "changePassword").mockImplementation(async (...values) => {
    const left = await changePassword(...values);
    sends[0]({ type: "lost" });
    return left;
  });
  fireEvent.submit(screen.getByLabelText("New password").closest("form")!);
  await vi.waitFor(() => expect(sends).toHaveLength(2));
  act(() => sends[1]({ type: "ready" }));
  expect(screen.queryByText(LINE)).toBeNull();
});

test("another account never sees what the last one had", async () => {
  await open("/settings");
  const { session } = useStore.getState();
  act(() => useStore.setState({ session: { ...session, status: "signedIn", account: { id: "a9", name: "nils", admin: true, servers: {}, ownPassword: true } } as typeof session }));
  expect(sends).toHaveLength(2);
  expect(useStore.getState().servers).toEqual([]);
  expect(useStore.getState().loaded).toBe(false);
});

test("what still waits stays over a new connection, and what was answered stays until there is live data", async () => {
  await open("/servers/survival");
  const shown = () => useStore.getState().servers.find(({ id }) => id === "survival")!;
  const { real } = useStore.getState();
  const resend = (to: number) => act(() => [...real.map((server) => ({ type: "server", server }) as const), { type: "ready" } as const].forEach((event) => sends[to](event)));
  vi.useFakeTimers();
  let answer!: () => void;
  const rename = (name: string, send: () => Promise<void>) => instant("survival", { key: name, apply: (server) => (server.name === name ? null : { name }), send, failed: "no" });
  act(() => sends[0]({ type: "lost" }));
  act(() => void rename("First", () => new Promise((resolve) => (answer = resolve))));
  act(() => reconnect());
  await asked();
  resend(1);
  expect(shown().name).toBe("First");
  await act(async () => answer());
  act(() => sends[1]({ type: "lost" }));
  await act(() => rename("Second", async () => {}));
  await act(() => vi.advanceTimersByTimeAsync(12_000));
  expect(shown().name).toBe("Second");
  act(() => reconnect());
  await asked();
  resend(2);
  // The backend never told about it: then it is not so.
  await act(() => vi.advanceTimersByTimeAsync(6000));
  expect(shown().name).toBe("Survival");
  expect(useStore.getState().waiting).toEqual([]);
});

test("asked twice at the start, as React does in development, the newer answer counts and one stream stays open", async () => {
  // Nobody whose data is still there from the test before, so the stream opens at once as on a fresh page.
  localStorage.setItem("specula-sample-session", "owner");
  const older = await api.session();
  localStorage.setItem("specula-sample-session", "jonas");
  const newer = await api.session();
  const waits: ((session: typeof older) => void)[] = [];
  const session = vi.spyOn(api, "session").mockImplementation(() => new Promise((resolve) => void waits.push(resolve)));
  let open = 0;
  vi.mocked(api.connect).mockImplementation((onEvent) => {
    open++;
    // As every stream starts.
    onEvent({ type: "owner", id: "a1" });
    return () => void open--;
  });
  render(<StrictMode><RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/settings"] })} useTransitions={false} /></StrictMode>);
  expect(waits).toHaveLength(2);
  await act(async () => waits[0](older));
  session.mockResolvedValue(newer);
  await act(async () => waits[1](newer));
  await asked();
  expect(accountNow()?.name).toBe("jonas");
  expect(open).toBe(1);
});
