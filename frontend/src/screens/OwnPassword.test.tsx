import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { instant, run } from "../actions";
import App from "../App";
import { api, ApiError, dev } from "../api";
import { typed } from "../api/testOwn";
import { toast } from "../components/beyond/primitives/toast";
import { getToasts } from "../components/beyond/primitives/toast/toastQueue";
import { showDev } from "../dev/open";
import i18n from "../i18n";
import { accountNow, applyEvent, reconnect, useStore } from "../store";
import { askPassword } from "../sure";

const KEY = "specula-sample-session";
const OTHER = "Someone else is signed in now. Nothing was changed.";
const save = (more: object = {}) => localStorage.setItem(KEY, JSON.stringify({ name: "lotte", admin: true, ownPassword: false, typedAt: Date.now(), ...more }));

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  save();
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], real: [], loaded: false, lost: false, ended: false });
});
afterEach(() => {
  cleanup();
  showDev(false);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(...entries: ({ pathname: string; state?: unknown } | string)[]) {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: entries });
  render(<RouterProvider router={router} useTransitions={false} />);
  return { router, path: () => router.state.location.pathname + router.state.location.search };
}
const page = () => screen.findByRole("heading", { name: "Choose your own password" });
const current = () => screen.getByLabelText<HTMLInputElement>("Current password");
const next = () => screen.getByLabelText<HTMLInputElement>("New password");
const button = () => screen.getByRole("button", { name: "Change password" });
const send = (now: string, then: string) => {
  fireEvent.change(current(), { target: { value: now } });
  fireEvent.change(next(), { target: { value: then } });
  fireEvent.click(button());
};
const gone = () => vi.waitFor(() => expect(screen.queryByRole("heading", { name: "Choose your own password" })).toBeNull());

test.each(["/", "/servers", "/servers/survival/console", "/account", "/accounts", "/settings", "/login", "/setup", "/new-password", "/nowhere"])("%s leads to the page for an own password, and nothing of the servers loads", async (address) => {
  const connect = vi.spyOn(api, "connect");
  const { path } = open(address);
  await page();
  expect(path()).toBe("/new-password");
  screen.getByText(/^Someone else set your current password/, { selector: "p" });
  expect(document.activeElement).toBe(current());
  await vi.waitFor(() => expect(document.title).toBe("Choose your own password - Specula"));
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(connect).not.toHaveBeenCalled();
  expect(useStore.getState().servers).toEqual([]);
});

test.each([["/servers/survival/players?a=1", "/servers/survival/players?a=1"], ["/new-password", "/servers"], ["/nowhere", "/servers"]])("after the change %s opens %s, live data starts once, and back does not lead to the page", async (address, wanted) => {
  const connect = vi.spyOn(api, "connect");
  const { router, path } = open("/settings", address);
  await page();
  send("old password", "long enough");
  await gone();
  await vi.waitFor(() => expect(path()).toBe(wanted));
  await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));
  expect(connect).toHaveBeenCalledOnce();
  await screen.findByText("Your password is changed. You are signed out everywhere else.");
  await act(() => router.navigate(-1));
  expect(path()).toBe("/settings");
  await act(() => router.navigate("/new-password"));
  expect(path()).toBe("/servers");
});

test("a reload keeps the wanted page, and one on another host is not opened", async () => {
  const first = open("/accounts");
  await page();
  const { pathname, state } = first.router.state.location;
  cleanup();
  useStore.setState({ session: null });
  const again = open({ pathname, state });
  await page();
  send("old password", "long enough");
  await vi.waitFor(() => expect(again.path()).toBe("/accounts"));
  cleanup();
  expect(open({ pathname: "/new-password", state: { from: "//example.org" } }).path()).toBe("/servers");
});

test("signed out it leads to the sign in, and someone with an own password to the servers", async () => {
  localStorage.setItem(KEY, "");
  const out = open("/new-password");
  await screen.findByLabelText("User name");
  expect(out.path()).toBe("/login");
  cleanup();
  useStore.setState({ session: null });
  localStorage.setItem(KEY, "mira");
  const mira = open("/new-password");
  await screen.findByRole("link", { name: "Survival" });
  expect(mira.path()).toBe("/servers");
});

test("signing in leads there, a public page stays open", async () => {
  localStorage.setItem(KEY, "");
  const { router } = open("/login");
  fireEvent.change(await screen.findByLabelText("User name"), { target: { value: "lotte" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long enough" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await page();
  expect(document.activeElement).toBe(current());
  for (const [address, text] of [["/status/survival", "Survival"], ["/join/demo", /Survival/]] as const) {
    await act(() => router.navigate(address));
    await screen.findAllByText(text);
    expect(router.state.location.pathname).toBe(address);
  }
});

test("signing in on the way to a page leads there after the own password", async () => {
  localStorage.setItem(KEY, "");
  const { path } = open("/servers/survival/players?a=1");
  fireEvent.change(await screen.findByLabelText("User name"), { target: { value: "lotte" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long enough" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await page();
  send("old password", "another long one");
  await gone();
  await vi.waitFor(() => expect(path()).toBe("/servers/survival/players?a=1"));
});

test("each mistake says so in its field and moves the focus there", async () => {
  open("/servers");
  await page();
  const change = vi.spyOn(api, "changePassword");
  fireEvent.click(button());
  screen.getByText("Enter your password");
  expect(document.activeElement).toBe(current());
  send("old password", "short");
  screen.getByText(/^Use 10 to 200 characters/);
  expect(document.activeElement).toBe(next());
  expect(change).not.toHaveBeenCalled();
  send("wrong", "long enough");
  await screen.findByText("This password is wrong");
  expect([document.activeElement, current().value, next().value]).toEqual([current(), "", "long enough"]);
  send("long enough", "long enough");
  await screen.findByText("This is your current password. Choose another one.");
  expect(document.activeElement).toBe(next());
  change.mockRejectedValueOnce(new Error("no"));
  send("old password", "another long one");
  await screen.findByText("Your password was not changed. Try again.");
  expect([current().value, next().value, button().getAttribute("aria-busy")]).toEqual(["old password", "another long one", null]);
  expect(document.querySelector<HTMLInputElement>("input[autocomplete=username]")!.value).toBe("lotte");
  expect([current().autocomplete, next().autocomplete]).toEqual(["current-password", "new-password"]);
});

test("signing out works, cannot be pressed twice, and says when it did not", async () => {
  const { path } = open("/servers");
  await page();
  let answer = (_error?: Error) => {};
  const real = api.signOut;
  const out = vi.spyOn(api, "signOut").mockImplementation(() => new Promise((resolve, reject) => (answer = (error) => (error ? reject(error) : resolve(real())))));
  const leave = screen.getByRole("button", { name: "Sign out" });
  fireEvent.click(leave);
  fireEvent.click(leave);
  expect(out).toHaveBeenCalledOnce();
  await act(async () => answer(new Error("no")));
  await screen.findByText("That did not work. Try again.", { selector: ".beyToast__message" });
  await page();
  fireEvent.click(leave);
  await act(async () => answer());
  await screen.findByLabelText("User name");
  expect(path()).toBe("/login");
  expect(screen.queryByText(/^Your session was ended/)).toBeNull();
});

test("a password changed in another tab leads on with the next try, without a word about a wrong one", async () => {
  const connect = vi.spyOn(api, "connect");
  const { path } = open("/settings");
  await page();
  save({ ownPassword: true });
  send("wrong", "long enough");
  await gone();
  expect(path()).toBe("/settings");
  expect(connect).toHaveBeenCalledOnce();
  expect(screen.queryByText("This password is wrong")).toBeNull();
});

test("someone else who signed in in another tab does not find what was typed", async () => {
  open("/settings");
  await page();
  fireEvent.change(current(), { target: { value: "old password" } });
  fireEvent.change(next(), { target: { value: "long enough" } });
  save({ name: "nils" });
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  await screen.findByText("Signed in as nils");
  expect([current().value, next().value]).toEqual(["", ""]);
});

test("someone else who signed in while the page still asked who is there does not find what was typed", async () => {
  const real = api.session;
  const old = await real();
  let late = () => {};
  // The first question is the app's, the second the page's.
  vi.spyOn(api, "session").mockImplementationOnce(real).mockImplementationOnce(() => new Promise((resolve) => (late = () => resolve(old))));
  open("/settings");
  await page();
  fireEvent.change(current(), { target: { value: "old password" } });
  fireEvent.change(next(), { target: { value: "long enough" } });
  save({ name: "nils" });
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  await act(async () => late());
  await screen.findByText("Signed in as nils");
  expect([current().value, next().value]).toEqual(["", ""]);
});

test("a change sent after someone else signed in in another window never reaches their account", async () => {
  open("/settings");
  await page();
  const change = vi.spyOn(api, "changePassword");
  // Without a word: this page has no live data that would tell it.
  save({ name: "nils" });
  send("old password", "long enough");
  await screen.findByText("Signed in as nils");
  expect(change).not.toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ name: "nils", ownPassword: false });
  expect([current().value, next().value, button().getAttribute("aria-busy")]).toEqual(["", "", null]);
  await vi.waitFor(() => expect(getToasts().map(({ message }) => message)).toEqual([OTHER]));
});

test("a wrong password in the dialog, while another tab signed someone else in, shows them nothing of the last person", async () => {
  save({ ownPassword: true });
  open("/account");
  fireEvent.click(await screen.findByRole("button", { name: "Change password" }));
  const form = within(await screen.findByRole("dialog", { name: "Change password" }));
  await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));
  fireEvent.change(form.getByLabelText("Current password"), { target: { value: "wrong" } });
  fireEvent.change(form.getByLabelText("New password"), { target: { value: "long enough" } });
  localStorage.setItem(KEY, JSON.stringify({ name: "jonas", servers: { survival: "helper" }, ownPassword: true }));
  const seen: number[] = [];
  const stop = useStore.subscribe(({ session, servers }) => session?.status === "signedIn" && session.account.name === "jonas" && seen.push(servers.length));
  fireEvent.click(form.getByRole("button", { name: "Change password" }));
  await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
  stop();
  expect(seen[0]).toBe(0);
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText("This password is wrong")).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Change password" }));
  expect((await screen.findByLabelText<HTMLInputElement>("New password")).value).toBe("");
});

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
test.each<[string, string, () => Promise<unknown>, () => unknown]>([
  ["an action", "/servers/survival", () => screen.findByRole("button", { name: "Restart" }), () => void run("survival/power", "start", () => api.start("survival"))],
  ["a small change", "/servers/survival", () => screen.findByRole("button", { name: "Restart" }), () => void instant("survival", { key: "x", apply: () => ({}), send: () => api.setRestartAfterCrash("survival", false), failed: "It failed" })],
  ["a form", "/accounts", () => screen.findByRole("button", { name: "Edit mira" }), () => {
    press("Add account");
    fireEvent.change(screen.getByLabelText("User name"), { target: { value: "nils" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long enough" } });
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add account" }));
  }],
  ["the password question", "/settings", () => screen.findByRole("heading", { level: 1 }), async () => {
    act(() => void askPassword({ title: "Sure?", failed: "It failed" }));
    fireEvent.change(await screen.findByLabelText("Your password"), { target: { value: "long enough" } });
    press("Confirm");
  }],
  ["a page that loads", "/settings", () => screen.findByRole("heading", { level: 1 }), () => fireEvent.click(screen.getByRole("link", { name: "Account" }))],
])("%s that is refused for the password leads to the page, without a word that it failed", async (_, address, ready, act_) => {
  save({ ownPassword: true });
  open(address);
  await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));
  await ready();
  // Changed without an event, as when the live data is gone.
  save();
  const asked = vi.spyOn(api, "session");
  await act_();
  await page();
  expect(asked).toHaveBeenCalled();
  expect(document.activeElement).toBe(current());
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(getToasts().map(({ message }) => message)).toEqual([]);
});

test("news about the account while a refused call asks for the session do not hold the page up", async () => {
  save({ ownPassword: true });
  open("/settings");
  await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));
  save();
  const real = api.session;
  vi.spyOn(api, "session").mockImplementationOnce(async () => {
    applyEvent({ type: "owner", id: "a1" });
    return real();
  });
  await act(() => run("survival/power", "start", () => api.start("survival"), { failed: "It failed" }));
  await page();
  expect(getToasts()).toEqual([]);
});

test("a refused call whose session cannot be asked says that it failed, and the next one leads to the page", async () => {
  save({ ownPassword: true });
  open("/settings");
  await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));
  save();
  vi.spyOn(api, "session").mockRejectedValueOnce(new Error("no"));
  await act(() => run("survival/power", "start", () => api.start("survival"), { failed: "It failed" }));
  await screen.findByText("It failed", { selector: ".beyToast__message" });
  await act(() => run("survival/power", "start", () => api.start("survival"), { failed: "It failed" }));
  await page();
});

test("coming back to the tab leads on too, or to the sign in when the session is over", async () => {
  const back = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));
  open("/settings");
  await page();
  save({ ownPassword: true });
  await back();
  await gone();
  cleanup();
  save();
  useStore.setState({ session: null });
  open("/settings");
  await page();
  localStorage.setItem(KEY, "");
  await back();
  await screen.findByText(/^Your session was ended/, { selector: "p" });
});

test("an account removed meanwhile ends at the sign in with the next try", async () => {
  open("/settings");
  await page();
  localStorage.setItem(KEY, "");
  send("old password", "long enough");
  await screen.findByText(/^Your session was ended/, { selector: "p" });
  expect(screen.queryByText("Your password was not changed. Try again.")).toBeNull();
});

/** The page asks who is there only after it is drawn. Waits until that question is answered, so the next one is not it or behind it. */
async function openAsked() {
  const session = vi.spyOn(api, "session");
  open("/settings");
  await page();
  // The first question is the app's, the second the page's.
  await vi.waitFor(() => expect(session).toHaveBeenCalledTimes(2));
  await act(() => Promise.all(session.mock.results.map(({ value }) => value)));
}

test("an answer from before the change does not bring the page back", async () => {
  await openAsked();
  const old = await api.session();
  let late = () => {};
  vi.spyOn(api, "session").mockImplementationOnce(() => new Promise((resolve) => (late = () => resolve(old))));
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  send("old password", "long enough");
  await gone();
  const seen: unknown[] = [];
  const stop = useStore.subscribe(({ session }) => seen.push(session?.status === "signedIn" && session.account.ownPassword));
  await act(async () => late());
  stop();
  expect(seen).not.toContain(false);
});

/** nils signed in elsewhere after lotte, and each question about the session is answered when told. */
async function twoQuestions() {
  await openAsked();
  const lotte = await api.session();
  save({ name: "nils" });
  const nils = await api.session();
  const waits: ((session: typeof lotte) => void)[] = [];
  vi.spyOn(api, "session").mockImplementation(() => new Promise((resolve) => void waits.push(resolve)));
  return { waits, answer: (n: number, name: "lotte" | "nils") => act(async () => waits[n]({ lotte, nils }[name])), back: () => act(async () => void document.dispatchEvent(new Event("visibilitychange"))) };
}

test.each([[0, 1], [1, 0]])("who is signed in comes from the newest question when answer %i comes first", async (...order) => {
  const { waits, answer, back } = await twoQuestions();
  fireEvent.change(current(), { target: { value: "old password" } });
  vi.useFakeTimers();
  await back();
  await back();
  // Without an answer for so long it asks again.
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(waits).toHaveLength(2);
  for (const n of order) await answer(n, n ? "nils" : "lotte");
  expect(document.querySelector(".signedInAs")!.textContent).toContain("nils");
  // Nothing that was typed goes to the next person.
  expect(current().value).toBe("");
});

test.each(["tab", "form"])("nobody else's password is changed when the %s asked first", async (first) => {
  const { waits, answer, back } = await twoQuestions();
  const change = vi.spyOn(api, "changePassword");
  if (first === "tab") await back();
  send("old password", "long enough");
  if (first === "form") await back();
  expect(waits).toHaveLength(2);
  if (first === "tab") await answer(0, "lotte");
  await answer(first === "tab" ? 1 : 0, "nils");
  expect(change).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(getToasts().map(({ message }) => message)).toEqual([OTHER]));
});

test("someone else who signs in while the change is under way gets an empty form for their own password, and is told", async () => {
  open("/servers");
  await page();
  const change = vi.spyOn(api, "changePassword");
  const { id } = accountNow()!;
  send("old password", "long enough");
  await vi.waitFor(() => expect(change).toHaveBeenCalledWith(id, typed("old password"), "long enough"));
  save({ name: "nils" });
  await screen.findByText(OTHER, { selector: ".beyToast__message" });
  expect([accountNow()?.name, current().value, next().value]).toEqual(["nils", "", ""]);
  expect(document.activeElement).toBe(current());
});

test("refused for someone else, and nobody answers who it is: nothing that was typed stays", async () => {
  open("/servers");
  await page();
  vi.spyOn(api, "changePassword").mockImplementation(async () => {
    vi.spyOn(api, "session").mockRejectedValue(new ApiError("unreachable"));
    throw new ApiError("otherAccount");
  });
  send("old password", "long enough");
  await screen.findByText(OTHER, { selector: ".beyToast__message" });
  expect([current().value, next().value]).toEqual(["", ""]);
  expect(document.activeElement).toBe(current());
  expect(button().getAttribute("aria-busy")).not.toBe("true");
});

test("an answer from before the sign in does not end it", async () => {
  localStorage.setItem(KEY, "");
  const { router } = open("/login");
  await screen.findByLabelText("User name");
  await act(() => router.navigate("/status/survival"));
  let late = () => {};
  vi.spyOn(api, "session").mockImplementationOnce(() => new Promise((resolve) => (late = () => resolve({ status: "signedOut" }))));
  await act(() => router.navigate("/login"));
  fireEvent.change(await screen.findByLabelText("User name"), { target: { value: "mira" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long enough" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  await screen.findByRole("link", { name: "Survival" });
  await act(async () => late());
  expect(router.state.location.pathname).toBe("/servers");
  expect(useStore.getState().session?.status).toBe("signedIn");
});

test("an open app that connects again after an admin set the password gives way to the page", async () => {
  save({ ownPassword: true });
  const { path } = open("/settings");
  await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));
  save();
  act(reconnect);
  await page();
  expect(path()).toBe("/new-password");
});

test("the dev tools open the page and leave it", async () => {
  localStorage.setItem(KEY, "admin");
  showDev(true);
  const { path } = open("/servers");
  fireEvent.click(await screen.findByRole("tab", { name: "Pages" }));
  const panel = within(screen.getByRole("complementary", { name: "Dev tools" }));
  fireEvent.click(panel.getByRole("button", { name: "Given password" }));
  await page();
  screen.getByRole("button", { name: "Dev tools" });
  fireEvent.click(panel.getByRole("button", { name: "Player" }));
  await screen.findByRole("heading", { name: "Nobody by that name was here" });
  fireEvent.click(panel.getByRole("button", { name: "Given password" }));
  await page();
  fireEvent.click(panel.getByRole("button", { name: "Helper" }));
  await gone();
  await vi.waitFor(() => expect(path()).toBe("/servers"));
  fireEvent.click(panel.getByRole("button", { name: "Given password" }));
  await page();
  fireEvent.click(panel.getByRole("tab", { name: "Data" }));
  fireEvent.click(panel.getByRole("button", { name: "lotte's password" }));
  await gone();
});
