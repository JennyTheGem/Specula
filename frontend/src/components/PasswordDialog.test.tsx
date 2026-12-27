import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, test, vi } from "vitest";

import { api } from "../api";
import i18n from "../i18n";
import { passwordNeeded, startSession } from "../store";
import { askPassword } from "../sure";
import PasswordDialog from "./PasswordDialog";

const signedIn = (id: string) => ({ status: "signedIn" as const, confirmedFor: 0, account: { id, name: id, admin: true, servers: {}, ownPassword: true } });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a second Enter does not send the password twice, and nothing closes while it is out", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  let answer!: (left: number | null) => void;
  const confirm = vi.spyOn(api, "confirmPassword").mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  render(<MemoryRouter><PasswordDialog /></MemoryRouter>);
  act(() => void askPassword({ title: "Sure?" }));
  const field = await screen.findByLabelText<HTMLInputElement>("Your password");
  fireEvent.change(field, { target: { value: "long enough" } });
  fireEvent.submit(field.form!);
  fireEvent.submit(field.form!);
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Confirm" }).getAttribute("aria-busy")).toBe("true");
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
  await act(async () => answer(null));
  screen.getByText("This password is wrong");
  expect(screen.getByRole("button", { name: "Confirm" }).getAttribute("aria-busy")).toBeNull();
});

async function send() {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  startSession(signedIn("a1"));
  let answer!: (left: number | null) => void;
  vi.spyOn(api, "confirmPassword").mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  render(<MemoryRouter><PasswordDialog /></MemoryRouter>);
  act(() => void askPassword({ title: "Sure?" }));
  const field = await screen.findByLabelText<HTMLInputElement>("Your password");
  fireEvent.change(field, { target: { value: "long enough" } });
  fireEvent.submit(field.form!);
  return (left: number | null) => act(async () => answer(left));
}

test("a newer question does not look busy with the password of an older one", async () => {
  await send();
  act(() => void askPassword({ title: "Another?" }));
  const dialog = within(await screen.findByRole("alertdialog", { name: "Another?" }));
  expect(dialog.getByRole("button", { name: "Confirm" }).getAttribute("aria-busy")).toBeNull();
  expect(dialog.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", false);
});

test("a password that is checked after signing out does not count for the next account", async () => {
  const answer = await send();
  act(() => startSession(signedIn("a2")));
  await answer(60_000);
  expect(passwordNeeded()).toBe(true);
});
