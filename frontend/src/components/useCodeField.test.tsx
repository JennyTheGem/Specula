import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev } from "../api";
import { typed } from "../api/testOwn";
import App from "../App";
import i18n from "../i18n";
import { accountNow, useStore } from "../store";
import { askPassword } from "../sure";
import { toast } from "./beyond/primitives/toast";

const KEY = "specula-sample-session";
const CODE = "Code from your authenticator app";
const WRONG = "Password or code is wrong. Each code works only once.";
const SHORT = "Enter the 6 digits from the app or a recovery code";
/** The line under a field. A screen reader gets a copy of it a moment later. */
const LINE = { selector: ".beyField__error span" };

const as = (name: string, twoFactor: boolean, more: object = {}) => localStorage.setItem(KEY, JSON.stringify({ name, admin: true, twoFactor, typedAt: Date.now(), ...more }));
beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem(KEY, "");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], real: [], loaded: false, lost: false, ended: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(name: string, twoFactor: boolean, more?: object) {
  as(name, twoFactor, more);
  render(<MemoryRouter initialEntries={["/account"]} useTransitions={false}><App /></MemoryRouter>);
  await vi.waitFor(() => expect(accountNow()?.name).toBe(name));
  await screen.findAllByRole("heading");
}
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const fill = (label: string, value: string) => void fireEvent.change(field(label), { target: { value } });
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

test("a question without two-factor has no field for a code and sends none", async () => {
  await open("admin", false);
  const send = vi.fn(async () => null);
  act(() => void askPassword({ title: "Sure?", send }));
  await screen.findByLabelText("Your password");
  expect(screen.queryByLabelText(CODE)).toBeNull();
  fill("Your password", "wrong");
  await press("Confirm");
  screen.getByText("This password is wrong", LINE);
  expect(send.mock.calls).toEqual([[typed("wrong")]]);
});

test("with it on the question needs both in one call, says never which was wrong, and a recovery code works too", async () => {
  await open("admin", true);
  const confirm = vi.spyOn(api, "confirmPassword");
  let sure!: Promise<boolean>;
  act(() => void (sure = askPassword({ title: "Sure?" })));
  await screen.findByLabelText("Your password");
  // No password manager takes it for a password.
  expect([field(CODE).type, field(CODE).autocomplete, field(CODE).name]).toEqual(["text", "one-time-code", "code"]);
  for (const nothing of ["", "1234", "my password"]) {
    fill("Your password", "long enough");
    fill(CODE, nothing);
    await press("Confirm");
    screen.getByText(SHORT, LINE);
    expect(document.activeElement).toBe(field(CODE));
  }
  expect(confirm).not.toHaveBeenCalled();
  for (const [password, code] of [["wrong", "111111"], ["long enough", "000000"]]) {
    fill("Your password", password);
    fill(CODE, code);
    await press("Confirm");
    // The line of the last try can still fade out.
    await vi.waitFor(() => expect([field("Your password").value, field(CODE).value]).toEqual(["", ""]));
    await screen.findByText(WRONG, LINE);
    expect(document.activeElement).toBe(field("Your password"));
  }
  fill("Your password", "long enough");
  fill(CODE, "abcd efgh jklm npqr");
  await press("Confirm");
  expect(await sure).toBe(true);
  expect(confirm.mock.lastCall).toEqual(["a4", typed("long enough", "abcd efgh jklm npqr")]);
});

test("while the digits have to wait the question still takes a recovery code", async () => {
  await open("admin", true);
  const send = vi.fn(async (): Promise<number | null> => null).mockRejectedValueOnce(new ApiError("wait", 60_000));
  act(() => void askPassword({ title: "Sure?", send }));
  await screen.findByLabelText("Your password");
  const both = (code: string) => (fill("Your password", "long enough"), fill(CODE, code));
  both("111111");
  await press("Confirm");
  screen.getByText("Too many tries. Wait for the next one, or use a recovery code.", LINE);
  screen.getByRole("timer");
  // Too old once the wait is over, and a dead one would count as wrong.
  expect([field("Your password").value, field(CODE).value]).toEqual(["long enough", ""]);
  both("222222");
  await press("Confirm");
  expect(send).toHaveBeenCalledOnce();
  both("ABCD-EFGH-JKLM-NPQR");
  await press("Confirm");
  expect(send).toHaveBeenCalledTimes(2);
  screen.getByText(WRONG, LINE);
});

test("a recovery code that was refused has to wait as well", async () => {
  await open("admin", true);
  const wait = new ApiError("wait", 60_000);
  const send = vi.fn(async (): Promise<number | null> => null).mockRejectedValueOnce(wait).mockRejectedValueOnce(wait);
  act(() => void askPassword({ title: "Sure?", send }));
  await screen.findByLabelText("Your password");
  fill("Your password", "long enough");
  for (const code of ["111111", "ABCD-EFGH-JKLM-NPQR"]) {
    fill(CODE, code);
    await press("Confirm");
  }
  await screen.findByText("Too many tries. Wait a moment before the next one.", LINE);
  expect(screen.queryByText(/or use a recovery code/, LINE)).toBeNull();
  // It was not used up.
  expect(field(CODE).value).toBe("ABCD-EFGH-JKLM-NPQR");
  expect(screen.getByRole("button", { name: "Confirm" }).getAttribute("aria-disabled")).toBe("true");
  await press("Confirm");
  expect(send).toHaveBeenCalledTimes(2);
});

test("a new password that has to wait empties the digits and keeps the rest, and a refused recovery code waits", async () => {
  await open("admin", true);
  await press("Change password");
  const change = vi.spyOn(api, "changePassword").mockRejectedValue(new ApiError("wait", 60_000));
  const dialog = within(await screen.findByRole("dialog", { name: "Change password" }));
  const save = () => act(async () => void fireEvent.click(dialog.getByRole("button", { name: "Change password" })));
  fill("Current password", "old password");
  fill("New password", "long enough");
  fill(CODE, "111111");
  await save();
  await dialog.findByText("Too many tries. Wait for the next one, or use a recovery code.");
  expect([field("Current password").value, field("New password").value, field(CODE).value]).toEqual(["old password", "long enough", ""]);
  fill(CODE, "ABCD-EFGH-JKLM-NPQR");
  await save();
  await dialog.findByText("Too many tries. Wait a moment before the next one.");
  await save();
  expect(change).toHaveBeenCalledTimes(2);
});

test("a new password needs the code too, and a code that was used up does not stay", async () => {
  await open("admin", true);
  await press("Change password");
  const change = vi.spyOn(api, "changePassword");
  const dialog = within(await screen.findByRole("dialog", { name: "Change password" }));
  const save = () => act(async () => void fireEvent.click(dialog.getByRole("button", { name: "Change password" })));
  fill("Current password", "old password");
  fill("New password", "long enough");
  await save();
  dialog.getByText(SHORT);
  expect([change.mock.calls.length, document.activeElement]).toEqual([0, field(CODE)]);
  fill(CODE, "000000");
  await save();
  await dialog.findByText(WRONG);
  expect([field("Current password").value, field(CODE).value, document.activeElement]).toEqual(["", "", field("Current password")]);
  fill("Current password", "long enough");
  fill(CODE, "111111");
  await save();
  await dialog.findByText("This is your current password. Choose another one.");
  expect(field(CODE).value).toBe("");
  fill("New password", "another long one");
  fill(CODE, "222222");
  await save();
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(change.mock.lastCall).toEqual(["a4", typed("long enough", "222222"), "another long one"]);
});

test("the page for an own password asks for the code as well", async () => {
  await open("lotte", true, { ownPassword: false });
  await screen.findByRole("heading", { name: "Choose your own password" });
  fill("Current password", "old password");
  fill("New password", "long enough");
  fill(CODE, "111111");
  await press("Change password");
  await vi.waitFor(() => expect(screen.queryByRole("heading", { name: "Choose your own password" })).toBeNull());
  expect(accountNow()).toMatchObject({ name: "lotte", ownPassword: true, twoFactor: true });
});

test("someone else signed in meanwhile: no code and no password goes out for them", async () => {
  await open("admin", true);
  await press("Change password");
  const change = vi.spyOn(api, "changePassword");
  await screen.findByLabelText(CODE);
  fill("Current password", "old password");
  fill("New password", "long enough");
  fill(CODE, "111111");
  as("mira", false, { admin: false, servers: { survival: "moderator" } });
  await act(async () => void fireEvent.submit(field(CODE).form!));
  await screen.findByText("Someone else is signed in now. Nothing was changed.", { selector: ".beyToast__message" });
  expect([change.mock.calls.length, accountNow()?.name, screen.queryByLabelText(CODE)]).toEqual([0, "mira", null]);
});
