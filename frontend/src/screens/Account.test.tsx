import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { applyEvent, passwordNeeded, signOut, startSession, useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false, ended: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(as = "admin") {
  localStorage.setItem("specula-sample-session", as);
  render(<MemoryRouter initialEntries={["/account"]} useTransitions={false}><App /></MemoryRouter>);
  const list = await screen.findByRole("list", { name: "Where you are signed in" });
  return { rows: () => within(list).getAllByRole("listitem").map((row) => row.textContent ?? "") };
}
const press = (name: string) => {
  const button = screen.getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
  return button;
};
const heading = () => screen.getByRole("heading", { name: "Where you are signed in" });

test("a helper sees name, role and sessions, and cannot sign out where nobody is", async () => {
  const { rows } = await open("jonas");
  await screen.findByText("Helper on Survival");
  screen.getByText("jonas");
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toContain("This device");
  const others = press("Sign out everywhere else");
  expect(others.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(others);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("a session ends without a question, and focus stays in the list", async () => {
  const { rows } = await open();
  expect(rows()).toHaveLength(4);
  press("Sign out Safari on iPhone");
  await screen.findByText("Safari on iPhone is signed out");
  await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
  expect(rows()).toHaveLength(3);
});

test("the menu of a row ends it too, with the same way back for the focus", async () => {
  const { rows } = await open();
  fireEvent.contextMenu(screen.getByText("Firefox on Linux"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
  await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
});

test("a row that was ended elsewhere takes the focus to the title too, a new sign in leaves it alone", async () => {
  const { rows } = await open();
  screen.getByRole("button", { name: "Sign out Firefox on Linux" }).focus();
  act(() => dev!.addSession());
  await screen.findByText("Chrome on Android");
  expect(rows()[1]).toContain("Chrome on Android");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Sign out Firefox on Linux");
  await act(() => api.endOtherSessions());
  await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
});

test("everywhere else asks once", async () => {
  const { rows } = await open();
  press("Sign out everywhere else");
  const ask = within(await screen.findByRole("alertdialog", { name: "Sign out everywhere else?" }));
  ask.getByText(/^3 other devices/);
  fireEvent.click(ask.getByRole("button", { name: "Sign out" }));
  await screen.findByText("You are signed out everywhere else");
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
});

test("the password changes in one form, a wrong one is said at its field", async () => {
  const { rows } = await open();
  press("Change password");
  const form = within(await screen.findByRole("dialog", { name: "Change password" }));
  const current = form.getByLabelText<HTMLInputElement>("Current password");
  const next = form.getByLabelText<HTMLInputElement>("New password");
  expect([current.autocomplete, next.autocomplete]).toEqual(["current-password", "new-password"]);
  expect(document.querySelector<HTMLInputElement>("[autocomplete=username]")?.value).toBe("admin");
  const save = () => fireEvent.click(form.getByRole("button", { name: "Change password" }));
  save();
  form.getByText("Enter your password");
  expect(document.activeElement).toBe(current);
  fireEvent.change(current, { target: { value: "wrong" } });
  save();
  form.getByText("Use at least 10 characters");
  expect(document.activeElement).toBe(next);
  fireEvent.change(next, { target: { value: "long enough" } });
  save();
  await form.findByText("This password is wrong");
  expect([document.activeElement, current.value, next.value]).toEqual([current, "", "long enough"]);
  expect(rows()).toHaveLength(4);
  fireEvent.change(current, { target: { value: "old password" } });
  save();
  await screen.findByText("Your password is changed. You are signed out everywhere else.");
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(passwordNeeded()).toBe(false);
});

test("a session that was ended elsewhere leads to the sign in page, which says so until the next one", async () => {
  await open();
  act(() => dev!.endSession());
  await screen.findByText("Your session was ended. Sign in again to continue.", { selector: "p" });
  expect(screen.queryByRole("alert")?.textContent).toBeFalsy();
  fireEvent.change(screen.getByLabelText("User name"), { target: { value: "admin" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long enough" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
  await screen.findByLabelText("Password");
  expect(screen.queryByText(/session was ended/, { selector: "p" })).toBeNull();
});

test("a session that ends under an open question leaves the focus in the first field", async () => {
  await open();
  press("Sign out everywhere else");
  await screen.findByRole("alertdialog");
  act(() => dev!.endSession());
  // A browser gives the focus of the question to the first button that is left, jsdom does not.
  screen.getAllByRole("button")[0].focus();
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("User name")));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("the line goes for good once a sign in failed", async () => {
  await open();
  act(() => dev!.endSession());
  await screen.findByText(/session was ended/, { selector: "p" });
  const enter = (password: string) => {
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  };
  fireEvent.change(screen.getByLabelText("User name"), { target: { value: "admin" } });
  enter("wrong");
  await screen.findByText(i18n.t("login.wrong"), { selector: "[role=alert] *, [role=alert]" });
  enter("long enough");
  expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("aria-busy")).toBe("true");
  expect(screen.queryByText(/session was ended/, { selector: "p" })).toBeNull();
  // Else it signs in during the next test.
  await vi.waitFor(() => expect(useStore.getState().session?.status).toBe("signedIn"));
});

test("signing out is not told as an ended session, even when its last event comes late", async () => {
  await open();
  await act(signOut);
  act(() => applyEvent({ type: "ended" }));
  expect(useStore.getState().ended).toBe(false);
});

test("a password change that comes through after its session does not count as typed for the next one", async () => {
  await open();
  let done = (_left: number) => {};
  vi.spyOn(api, "changePassword").mockReturnValue(new Promise((resolve) => (done = resolve)));
  press("Change password");
  const form = within(await screen.findByRole("dialog", { name: "Change password" }));
  fireEvent.change(form.getByLabelText("Current password"), { target: { value: "old password" } });
  fireEvent.change(form.getByLabelText("New password"), { target: { value: "long enough" } });
  fireEvent.click(form.getByRole("button", { name: "Change password" }));
  act(() => startSession({ status: "signedIn", confirmedFor: 0, account: { id: "a3", name: "jonas", admin: false, servers: {} } }));
  await act(async () => done(60_000));
  expect(passwordNeeded()).toBe(true);
});
