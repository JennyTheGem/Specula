import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { dev } from "./api";
import App from "./App";
import { showDev, useDev } from "./dev/open";
import i18n from "./i18n";
import { applyEvent, useStore } from "./store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "");
  dev!.reset();
  useStore.setState({ session: null, loaded: false, ended: false });
});
afterEach(() => {
  cleanup();
  showDev(false);
  useDev.setState({ unencrypted: false });
  vi.unstubAllGlobals();
});

const secure = (value: boolean | undefined) => vi.stubGlobal("isSecureContext", value);
const page = (path: string) => <RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />;
const open = (path: string) => void render(page(path));
const notes = () => screen.queryAllByRole("note").map(({ textContent }) => textContent);
const isBefore = (note: Element, field: Element) => Boolean(note.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING);
const RISK = /not encrypted.*can read your password\.$/;
const FIX = /not encrypted.*can read your password\. Set up HTTPS, or open Specula through an SSH tunnel\.$/;

test("the sign in page warns above its fields, says it once, and the focus stays in the first one", async () => {
  secure(false);
  open("/login");
  const name = await screen.findByLabelText("User name");
  expect(notes()).toEqual([expect.stringMatching(RISK)]);
  expect(isBefore(screen.getByRole("note"), name)).toBe(true);
  expect(document.activeElement).toBe(name);
  const spoken = () => [...document.querySelectorAll("[aria-live]")].flatMap(({ textContent }) => (RISK.test(textContent ?? "") ? [textContent] : []));
  await waitFor(() => expect(spoken()).toHaveLength(1));
  document.querySelectorAll("[aria-live]").forEach((region) => region.replaceChildren());
  fireEvent.change(name, { target: { value: "admin" } });
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 100))));
  expect(spoken()).toEqual([]);
});

const heard = () => [...document.querySelectorAll("[aria-live]")].map(({ textContent }) => textContent).join("");
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const passAccount = async () => {
  dev!.setup("open");
  open("/setup");
  fireEvent.change(await screen.findByLabelText("User name"), { target: { value: "admin" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long enough" } });
  await press("Next");
};

test("a later step in another language does not say it again", async () => {
  secure(false);
  await passAccount();
  await waitFor(() => expect(heard()).toMatch(/not encrypted/));
  await act(async () => void (await i18n.changeLanguage("de")));
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 100))));
  expect(document.querySelector("[role=note]")?.textContent).toMatch(/nicht verschlüsselt/);
  expect(heard()).not.toMatch(/nicht verschlüsselt/);
});

test("after an ended session each line is said once, also in the development build", async () => {
  secure(false);
  localStorage.setItem("specula-sample-session", "admin");
  render(<StrictMode>{page("/servers")}</StrictMode>);
  await waitFor(() => expect(useStore.getState().loaded).toBe(true));
  document.querySelectorAll("[aria-live]").forEach((region) => region.replaceChildren());
  act(() => applyEvent({ type: "ended" }));
  await waitFor(() => expect(heard()).toMatch(/not encrypted/));
  expect(heard().match(/not encrypted|session was ended/g)).toEqual(["not encrypted", "session was ended"]);
});

test.each(["sign in", "setup code", "last step of the setup"])("without a clipboard copying says that it takes HTTPS: %s", async (where) => {
  secure(false);
  if (where === "sign in") open("/login");
  else if (where === "setup code") {
    dev!.setup("code");
    open("/setup");
  } else {
    await passAccount();
    await press("Skip");
    fireEvent.click(screen.getByRole("checkbox"));
    await press("Next");
  }
  const buttons = await waitFor(() => {
    const found = document.querySelectorAll("button.beyCopyText");
    expect(found).toHaveLength(where === "sign in" ? 1 : 2);
    return found;
  });
  for (const button of buttons) {
    document.querySelectorAll("[aria-live]").forEach((region) => region.replaceChildren());
    fireEvent.click(button);
    await waitFor(() => expect(heard()).toMatch(/Could not copy. Your browser only allows it over HTTPS.$/));
  }
});

test.each([true, undefined])("nothing shows with isSecureContext %s", async (value) => {
  secure(value);
  open("/login");
  await screen.findByLabelText("User name");
  expect(notes()).toEqual([]);
});

test("the setup says it above the owner's password, with what to do, and not yet at the code", async () => {
  secure(false);
  dev!.setup("code");
  open("/setup");
  await screen.findByRole("textbox", { name: "Setup code" });
  expect(notes()).toEqual([]);
  cleanup();
  useStore.setState({ session: null });
  dev!.setup("open");
  open("/setup");
  const password = await screen.findByLabelText("Password");
  expect(notes()).toEqual([expect.stringMatching(FIX)]);
  expect(isBefore(screen.getByRole("note"), password)).toBe(true);
});

test.each([["owner", 1], ["admin", 1], ["nora", 0], ["mira", 0], ["jonas", 0]] as const)("above the list of servers %s sees %i of it", async (who, count) => {
  secure(false);
  localStorage.setItem("specula-sample-session", who);
  open("/servers");
  await waitFor(() => expect(useStore.getState().loaded).toBe(true));
  expect(notes()).toEqual(Array(count).fill(expect.stringMatching(FIX)));
});

test("public pages without a password say nothing", async () => {
  secure(false);
  for (const [path, ready] of [["/join/demo", /Minecraft name/], ["/status/survival", /Survival/]] as const) {
    open(path);
    await waitFor(() => expect(document.body.textContent).toMatch(ready));
    expect([path, notes()]).toEqual([path, []]);
    cleanup();
  }
});

test("the dev tools can pretend it and take it back, also with a reset", async () => {
  secure(true);
  showDev(true);
  open("/login");
  fireEvent.click(await screen.findByRole("tab", { name: "Data" }, { timeout: 10_000 }));
  const button = screen.getByRole("button", { name: "Without HTTPS" });
  for (const on of [true, false]) {
    fireEvent.click(button);
    expect([notes().length, button.getAttribute("aria-pressed")]).toEqual([Number(on), String(on)]);
  }

  fireEvent.click(button);
  expect(notes()).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Reset sample data" }));
  await screen.findByLabelText("User name");
  expect([notes().length, screen.getByRole("button", { name: "Without HTTPS" }).getAttribute("aria-pressed")]).toEqual([0, "false"]);
});
