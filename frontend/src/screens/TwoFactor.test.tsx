import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BrowserRouter, MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, ApiError, dev } from "../api";
import i18n from "../i18n";
import { accountNow, useStore } from "../store";

const KEY = "specula-sample-session";
const CODE = "Code from your authenticator app";
const RECOVERY = "Recovery code";
const WRONG = "This code is wrong. Each one works only once, so wait for the next.";
const OVER = "Time or tries for the code ran out. Enter your password again.";
const CLOCK = /^The clock of this device or of the server is wrong/;
/** The line under a field. A screen reader gets a copy of it a moment later. */
const LINE = { selector: ".beyField__error span" };

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem(KEY, "");
  dev!.reset();
  useStore.setState({ session: null, servers: [], real: [], loaded: false, lost: false, ended: false, codeStep: null });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = (path = "/servers/creative/players") => render(<MemoryRouter initialEntries={[path]} useTransitions={false}><App /></MemoryRouter>);
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) => act(async () => void fireEvent.change(field(label), { target: { value } }));
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
/** The right password of finja, then the step for her code. */
async function toCode(password = "long enough") {
  await screen.findByLabelText("User name");
  await type("User name", "finja");
  await type("Password", password);
  await press("Sign in");
  return screen.findByLabelText<HTMLInputElement>(CODE);
}
const { now } = performance;
const pass = (ms: number) => void vi.spyOn(performance, "now").mockImplementation(() => now.call(performance) + ms);
const atPassword = () => {
  expect(screen.queryByLabelText(CODE)).toBeNull();
  expect([field("User name").value, field("Password").value, document.activeElement]).toEqual(["finja", "", field("Password")]);
};

test("the right password alone signs nobody in and asks for nothing of the servers, the last digit of the code sends it, to the page that was wanted", async () => {
  const connect = vi.spyOn(api, "connect");
  const send = vi.spyOn(api, "signInCode");
  show();
  const code = await toCode();
  expect([connect.mock.calls.length, accountNow(), useStore.getState().servers]).toEqual([0, null, []]);
  screen.getByRole("heading", { name: "Two-factor sign in" });
  screen.getByText("One more step to sign in as finja.");
  expect(document.activeElement).toBe(code);
  // A password manager fills what is a password or a name, and a phone offers the code.
  expect([code.type, code.autocomplete, code.inputMode]).toEqual(["text", "one-time-code", "numeric"]);
  expect(document.querySelector("[type=password], [autocomplete*=password], [autocomplete=username]")).toBeNull();
  await type(CODE, "12345");
  expect(send).not.toHaveBeenCalled();
  await press("Sign in");
  screen.getByText("Enter all 6 digits", LINE);
  expect(send).not.toHaveBeenCalled();
  await type(CODE, "123456");
  await screen.findByRole("heading", { name: "Players" });
  expect(send.mock.calls).toEqual([["123456"]]);
  expect(accountNow()).toMatchObject({ name: "finja", twoFactor: true });
});

test("a reload in the middle starts at the password", async () => {
  show();
  await toCode();
  cleanup();
  // What a reload leaves.
  useStore.setState(useStore.getInitialState());
  show("/login");
  await screen.findByLabelText("User name");
  expect(screen.queryByLabelText(CODE)).toBeNull();
  expect(screen.queryByText(OVER)).toBeNull();
});

test("a wrong code says so, empties the field and keeps the focus there, a used one too, and the clock only when it is off", async () => {
  show();
  await toCode();
  await type(CODE, "000000");
  await screen.findByText(WRONG, LINE);
  expect([field(CODE).value, document.activeElement, screen.queryByText(CLOCK)]).toEqual(["", field(CODE), null]);
  const send = vi.spyOn(api, "signInCode");
  for (const [clockOff, shown] of [[30_000, false], [31_000, true]] as const) {
    send.mockResolvedValueOnce({ status: "wrong", clockOff });
    await type(CODE, "111111");
    await screen.findByText(WRONG, LINE);
    expect(screen.queryByText(CLOCK) !== null, String(clockOff)).toBe(shown);
  }
  await type(CODE, "1");
  // The line itself fades out.
  expect([field(CODE).getAttribute("aria-invalid"), screen.queryByText(CLOCK)]).toEqual([null, null]);
});

test("too many wrong codes count down and send nothing meanwhile, a recovery code in any form still works", async () => {
  show();
  await toCode();
  const send = vi.spyOn(api, "signInCode").mockRejectedValueOnce(new ApiError("wait", 60_000));
  await type(CODE, "111111");
  await screen.findByText("Too many tries. Wait for the next one, or use a recovery code.", LINE);
  expect(screen.getByRole("timer").textContent).toMatch(/^Next try in (1:00|0:59)$/);
  await type(CODE, "222222");
  fireEvent.submit(field(CODE).form!);
  expect(send).toHaveBeenCalledOnce();
  await press("Use a recovery code");
  const recovery = field(RECOVERY);
  expect([document.activeElement, recovery.type, recovery.autocomplete, recovery.value, screen.queryByRole("timer")]).toEqual([recovery, "text", "off", "", null]);
  await type(RECOVERY, "ABCD-EFGH");
  await press("Sign in");
  screen.getByText(/^A recovery code has 16 letters and digits/, LINE);
  expect(send).toHaveBeenCalledOnce();
  send.mockResolvedValueOnce({ status: "wrong", clockOff: 99_000 });
  await type(RECOVERY, "abcd efgh jklm npqr");
  await press("Sign in");
  await screen.findByText("This recovery code is wrong or was used already", LINE);
  expect(screen.queryByText(CLOCK)).toBeNull();
  await type(RECOVERY, "abcd efgh jklm npqr");
  await press("Sign in");
  await screen.findByRole("heading", { name: "Players" });
});

test("once the time is over the page goes back to the password by itself, with the name and the reason", async () => {
  show();
  await toCode();
  pass(5 * 60_000);
  // The page looks again, as after its time.
  await press("Use a recovery code");
  act(() => useStore.setState(({ codeStep }) => ({ codeStep: { ...codeStep!, until: performance.now() + 30 } })));
  await screen.findByText(OVER);
  atPassword();
  await type("Password", "long enough");
  await press("Sign in");
  await screen.findByLabelText(CODE);
});

test("a step that the backend ended leads back too, and a right code sent in time still counts", async () => {
  show();
  await toCode();
  const send = vi.spyOn(api, "signInCode").mockRejectedValueOnce(new ApiError("expired"));
  await type(CODE, "111111");
  await screen.findByText(OVER);
  atPassword();
  await type("Password", "long enough");
  await press("Sign in");
  await screen.findByLabelText(CODE);
  let answer!: (session: never) => void;
  send.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  act(() => useStore.setState(({ codeStep }) => ({ codeStep: { ...codeStep!, until: performance.now() + 50 } })));
  await type(CODE, "222222");
  expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("aria-busy")).toBe("true");
  expect(field(CODE).readOnly).toBe(true);
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(screen.queryByText(OVER)).toBeNull();
  await act(async () => answer((await real(send)) as never));
  await vi.waitFor(() => expect(accountNow()?.name).toBe("finja"));
});
async function real(send: { mockRestore: () => void }) {
  send.mockRestore();
  return api.signInCode("222222");
}

test("a failed answer keeps the code for another try, and a late one from a step that was left says nothing", async () => {
  show();
  await toCode();
  const send = vi.spyOn(api, "signInCode").mockRejectedValueOnce(new ApiError("unreachable"));
  await type(CODE, "111111");
  await screen.findByText("Could not reach Specula. Try again.");
  expect(field(CODE).value).toBe("111111");
  let fail!: (error: Error) => void;
  send.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
  await press("Sign in");
  // The browser's button, the page's own is off while it runs.
  await act(async () => void window.dispatchEvent(new PopStateEvent("popstate")));
  act(() => useStore.setState({ codeStep: null }));
  await act(async () => fail(new ApiError("expired")));
  expect(screen.queryByText(OVER)).toBeNull();
  expect(screen.queryByLabelText(CODE)).toBeNull();
});

test("back leads to the password with the name kept, with the page's button and with the browser's", async () => {
  show();
  await toCode();
  await press("Back to the password");
  atPassword();
  expect(screen.queryByText(OVER)).toBeNull();
  await new Promise((resolve) => setTimeout(resolve, 50));
  await type("Password", "long enough");
  await press("Sign in");
  await screen.findByLabelText(CODE);
  act(() => window.history.back());
  await screen.findByLabelText("User name");
  atPassword();
});

test.each([["admin", false], ["finja", true]])("one press of the browser's back after the sign in of %s leads to the page from before it", async (name, twoFactor) => {
  window.history.pushState(null, "", "/status/survival");
  window.history.pushState(null, "", "/servers/creative/players");
  render(<BrowserRouter useTransitions={false}><App /></BrowserRouter>);
  await screen.findByLabelText("User name");
  await type("User name", name);
  await type("Password", "long enough");
  await press("Sign in");
  if (twoFactor) {
    await screen.findByLabelText(CODE);
    await type(CODE, "123456");
  }
  await screen.findByRole("heading", { name: "Players" });
  expect(window.location.pathname).toBe("/servers/creative/players");
  await act(async () => window.history.back());
  await vi.waitFor(() => expect(window.location.pathname).toBe("/status/survival"));
});

test.each(["a reload", "the forward button"])("%s on the code step leaves no entry where the browser's back does nothing", async (how) => {
  const popped = () => new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
  const moved = (move: () => void) => act(() => (move(), popped()));
  window.history.pushState(null, "", "/status/survival");
  window.history.pushState(null, "", "/servers/creative/players");
  const open = () => render(<BrowserRouter useTransitions={false}><App /></BrowserRouter>);
  open();
  await toCode();
  const { state } = window.history;
  if (how === "a reload") {
    cleanup();
    await popped();
    window.history.pushState(state, "", "/login");
    useStore.setState(useStore.getInitialState());
    open();
  } else {
    await moved(() => window.history.back());
    await moved(() => window.history.forward());
  }
  await vi.waitFor(() => expect(window.history.state.codeStep).toBeUndefined());
  await screen.findByLabelText("User name");
  await type("User name", "admin");
  await type("Password", "long enough");
  await press("Sign in");
  await screen.findByRole("heading", { name: "Players" });
  await moved(() => window.history.back());
  expect(window.location.pathname).toBe("/status/survival");
});

test("the browser's back does nothing while a code is on its way, and leads to the password afterwards", async () => {
  show();
  await toCode();
  let answer!: (wrong: { status: "wrong"; clockOff: number }) => void;
  const send = vi.spyOn(api, "signInCode").mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  const back = async () => {
    const gone = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
    window.history.back();
    await act(() => gone);
  };
  await type(CODE, "111111");
  await back();
  await back();
  expect(field(CODE).value).toBe("111111");
  await act(async () => answer({ status: "wrong", clockOff: 0 }));
  await screen.findByText(WRONG, LINE);
  await back();
  await screen.findByLabelText("User name");
  atPassword();
  expect(send).toHaveBeenCalledOnce();
});

test("a recovery code pasted into the cells lands in its own field and sends nothing, pasted digits go", async () => {
  show();
  await toCode();
  const send = vi.spyOn(api, "signInCode");
  const paste = (text: string) => act(async () => void fireEvent.paste(field(CODE), { clipboardData: { getData: () => text } }));
  await paste(" abcd-2345-6789-npqr\n");
  expect([field(RECOVERY).value.trim(), document.activeElement, send.mock.calls.length]).toEqual(["abcd-2345-6789-npqr", field(RECOVERY), 0]);
  await press("Use the app");
  // All of them at once, as they were saved.
  await paste("abcd-2345-6789-npqr\nefgh-2345-6789-npqr");
  await press("Sign in");
  screen.getByText(/^A recovery code has 16 letters and digits/, LINE);
  expect(send).not.toHaveBeenCalled();
  await press("Use the app");
  send.mockResolvedValueOnce({ status: "wrong", clockOff: 0 });
  await paste("123 456");
  await screen.findByText(WRONG, LINE);
  await paste("ABCD 2345 6789 NPQR");
  expect(screen.queryByText(WRONG, LINE)).toBeNull();
  await press("Sign in");
  await screen.findByRole("heading", { name: "Players" });
  expect(send.mock.calls).toEqual([["123456"], ["ABCD 2345 6789 NPQR"]]);
});

test("a step that another tab used up goes on with who signed in there, but never as someone else", async () => {
  show();
  await toCode();
  const send = vi.spyOn(api, "signInCode").mockRejectedValue(new ApiError("expired"));
  localStorage.setItem(KEY, "finja");
  await type(CODE, "111111");
  await vi.waitFor(() => expect(accountNow()?.name).toBe("finja"));
  cleanup();
  localStorage.setItem(KEY, "");
  useStore.setState({ session: null });
  show();
  await toCode();
  localStorage.setItem(KEY, "mira");
  await type(CODE, "222222");
  await screen.findByText(OVER);
  expect([accountNow(), send.mock.calls.length]).toEqual([null, 2]);
});

test("who signs in after a sign out does not get the page of the last one", async () => {
  localStorage.setItem(KEY, "owner");
  show("/servers/creative/players");
  await screen.findByRole("heading", { name: "Players" });
  await act(async () => (await import("../store")).signOut());
  await toCode();
  await type(CODE, "111111");
  await screen.findByRole("heading", { name: "Servers" });
});
