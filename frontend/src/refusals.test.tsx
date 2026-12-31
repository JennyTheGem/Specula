import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "./App";
import { api, ApiError, dev, NotBuiltError } from "./api";
import { toast } from "./components/beyond/primitives/toast";
import { getToasts } from "./components/beyond/primitives/toast/toastQueue";
import i18n from "./i18n";
import { useStore } from "./store";
import { askPassword } from "./sure";

const KEY = "specula-sample-session";
const WAIT = "Too many tries. Wait a moment before the next one.";
const BUSY = "Specula is busy right now. Try again in a moment.";
const COMMON = /^Many people use this password/;

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem(KEY, "owner");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], real: [], loaded: false, lost: false, ended: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (path: string) => render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
/** What a screen reader is told beside the page. */
const said = () => [...document.querySelectorAll("body > .sr-only")].map((region) => region.textContent).join();
const { now } = performance;
/** As if this many ms went by in all. */
function pass(ms: number) {
  vi.spyOn(performance, "now").mockImplementation(() => now.call(performance) + ms);
}
const heard = (button: HTMLElement) => [button.getAttribute("aria-disabled"), button.getAttribute("aria-busy")];

test("the sign in counts down after too many tries, sends nothing meanwhile, and keeps what was typed", async () => {
  localStorage.setItem(KEY, "");
  open("/login");
  const signIn = vi.spyOn(api, "signIn");
  await screen.findByLabelText("User name");
  type("User name", "owner");
  type("Password", "wait");
  await press("Sign in");
  await screen.findByText(WAIT);
  expect(screen.getByRole("timer").textContent).toMatch(/^Next try in 0:(20|19)$/);
  await vi.waitFor(() => expect(said()).toMatch(/Next try in 0:20/));
  const button = screen.getByRole("button", { name: "Sign in" });
  expect(heard(button)).toEqual(["true", null]);
  fireEvent.click(button);
  fireEvent.submit(button.closest("form")!);
  expect(signIn).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Password")).toHaveProperty("value", "wait");
  // Not every second.
  pass(5000);
  await vi.waitFor(() => expect(screen.getByRole("timer").textContent).toMatch(/0:1[45]/));
  expect(said()).toMatch(/0:20/);
  pass(20_000);
  await vi.waitFor(() => expect(screen.queryByRole("timer")).toBeNull());
  await vi.waitFor(() => expect(said()).toContain("You can try again now"));
  expect(screen.queryByText(WAIT)).toBeNull();
  type("Password", "long enough");
  await press("Sign in");
  await screen.findByRole("heading", { name: "Servers" });
});

test.each([
  ["busy", BUSY],
  ["unreachable", "Could not reach Specula. Try again."],
  ["late", "Could not reach Specula. Try again."],
  ["broken", "Could not reach Specula. Try again."],
  ["failed", "That did not work. Try again."],
] as const)("the sign in and the password question say what is wrong: %s", async (code, text) => {
  open("/servers");
  await screen.findByRole("heading", { name: "Servers" });
  vi.spyOn(api, "confirmPassword").mockRejectedValue(new ApiError(code));
  act(() => void askPassword({ title: "Sure?" }));
  const field = await screen.findByLabelText<HTMLInputElement>("Your password");
  fireEvent.change(field, { target: { value: "long enough" } });
  await press("Confirm");
  within(screen.getByRole("alertdialog")).getByText(text);
  await press("Cancel");
  cleanup();
  localStorage.setItem(KEY, "");
  open("/login");
  vi.spyOn(api, "signIn").mockRejectedValue(new ApiError(code));
  await screen.findByLabelText("User name");
  type("User name", "owner");
  type("Password", "long enough");
  await press("Sign in");
  screen.getByText(text);
});

test("the sign in says when the account needs a code, which no page asks for yet, and lets nobody in", async () => {
  localStorage.setItem(KEY, "");
  open("/login");
  vi.spyOn(api, "signIn").mockRejectedValue(new NotBuiltError());
  await screen.findByLabelText("User name");
  type("User name", "owner");
  type("Password", "long enough");
  await press("Sign in");
  screen.getByText("This account has two-factor sign in on. This version of Specula cannot ask for the code yet.");
  expect(useStore.getState().session).toEqual({ status: "signedOut" });
});

test("a password question counts down too, also one whose action takes the password itself", async () => {
  open("/servers");
  await screen.findByRole("heading", { name: "Servers" });
  const send = vi.fn(async () => Promise.reject(new ApiError("wait", 4000)));
  act(() => void askPassword({ title: "Sure?", send, failed: "It did not happen" }));
  const field = await screen.findByLabelText<HTMLInputElement>("Your password");
  fireEvent.change(field, { target: { value: "long enough" } });
  await press("Confirm");
  within(screen.getByRole("alertdialog")).getByText(WAIT);
  expect(screen.getByRole("timer").textContent).toBe("Next try in 0:04");
  expect(heard(screen.getByRole("button", { name: "Confirm" }))[0]).toBe("true");
  fireEvent.submit(field.form!);
  expect(send).toHaveBeenCalledOnce();
  expect(screen.queryByText("It did not happen")).toBeNull();
  pass(4000);
  await vi.waitFor(() => expect(screen.queryByRole("timer")).toBeNull());
  await press("Confirm");
  expect(send).toHaveBeenCalledTimes(2);
  await press("Cancel");
});

test("the own password: a common one says so in its field, a wait counts down", async () => {
  open("/account");
  await press((await screen.findByRole("button", { name: "Change password" })).textContent!);
  const dialog = within(await screen.findByRole("dialog"));
  const button = dialog.getByRole("button", { name: "Change password" });
  type("Current password", "long enough");
  type("New password", "password123");
  fireEvent.click(button);
  await dialog.findByText(COMMON);
  expect(document.activeElement).toBe(screen.getByLabelText("New password"));
  expect(getToasts()).toEqual([]);
  type("Current password", "wait");
  type("New password", "another long one");
  fireEvent.click(button);
  await dialog.findByText(WAIT);
  expect(heard(button)[0]).toBe("true");
  screen.getByRole("timer");
});

test("a new account: a common password and a name that was taken meanwhile are said in their fields", async () => {
  open("/accounts");
  await screen.findByText("mira");
  await press("Add account");
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("User name"), { target: { value: "nils" } });
  fireEvent.change(dialog.getByLabelText("Password"), { target: { value: "password123" } });
  const add = () => fireEvent.click(dialog.getByRole("button", { name: "Add account" }));
  // Its password was typed long ago.
  const question = await (add(), Promise.race([dialog.findByText(COMMON), screen.findByRole("alertdialog")]));
  expect(question.textContent).toMatch(COMMON);
  expect(document.activeElement).toBe(dialog.getByLabelText("Password"));
  fireEvent.change(dialog.getByLabelText("Password"), { target: { value: "long enough" } });
  vi.spyOn(api, "addAccount").mockRejectedValueOnce(new ApiError("taken"));
  add();
  await dialog.findByText("Another account has this name");
  expect(document.activeElement).toBe(dialog.getByLabelText("User name"));
  expect(getToasts()).toEqual([]);
});

test("a Minecraft name that does not exist, and Mojang without an answer, are said in the field", async () => {
  open("/account");
  fireEvent.click(await screen.findByRole("button", { name: "Change name" }));
  const field = screen.getByRole("textbox", { name: "Minecraft name" });
  for (const [name, text] of [["Nobody", "There is no Minecraft account called Nobody"], ["MojangDown", "Mojang does not answer right now. Try again later."]]) {
    fireEvent.change(field, { target: { value: name } });
    fireEvent.submit(field.closest("form")!);
    await screen.findByText(text);
    expect(document.activeElement).toBe(field);
  }
  expect(getToasts()).toEqual([]);
});
