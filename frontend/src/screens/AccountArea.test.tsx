import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import i18n from "../i18n";
import { setSession, useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(...pages: string[]) {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: pages });
  render(<RouterProvider router={router} useTransitions={false} />);
  return { path: () => router.state.location.pathname, back: () => act(() => void router.navigate(-1)) };
}
const nav = () => within(screen.getByRole("navigation", { name: "Main" }));
const tabs = () => within(screen.getByRole("navigation", { name: "Account" }));
const current = (part: ReturnType<typeof nav>) => part.getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page").map((link) => link.textContent);

test("your account, accounts and activity are tabs of one entry in the nav", async () => {
  const { path, back } = open("/accounts");
  await screen.findByRole("button", { name: "Add account" });
  expect(tabs().getAllByRole("link").map((link) => link.textContent)).toEqual(["Your account", "Accounts", "Activity"]);
  expect([current(tabs()), current(nav()), document.title]).toEqual([["Accounts"], ["Account"], "Accounts - Specula"]);
  expect(nav().queryByRole("link", { name: "Activity" })).toBeNull();
  expect(screen.getAllByRole("heading", { level: 1 }).map((title) => title.textContent)).toEqual(["Account"]);

  const activity = tabs().getByRole("link", { name: "Activity" });
  activity.focus();
  fireEvent.click(activity);
  await vi.waitFor(() => expect(path()).toBe("/activity"));
  expect(document.activeElement).toBe(activity);
  expect([current(tabs()), current(nav()), document.title]).toEqual([["Activity"], ["Account"], "Activity - Specula"]);

  // What had the focus goes with its tab.
  screen.getByRole("combobox", { name: "Person" }).focus();
  back();
  await vi.waitFor(() => expect(path()).toBe("/accounts"));
  await vi.waitFor(() => expect(document.activeElement).toBe(tabs().getByRole("link", { name: "Accounts" })));
});

test.each(["mira", "jonas"])("%s sees only their own account, without tabs", async (name) => {
  localStorage.setItem("specula-sample-session", name);
  for (const page of ["/accounts", "/activity"]) {
    const { path } = open(page);
    await screen.findByRole("heading", { name: "Servers" });
    expect(path()).toBe("/servers");
    cleanup();
  }
  open("/account");
  await screen.findByRole("button", { name: "Change password" });
  expect(screen.queryByRole("navigation", { name: "Account" })).toBeNull();
  expect(current(nav())).toEqual(["Account"]);
});

test("losing the admin role leads away from accounts, and takes the tabs from the own account", async () => {
  const { path } = open("/accounts");
  await screen.findByRole("button", { name: "Add account" });
  const demote = () => act(() => setSession({ status: "signedIn", confirmedFor: 0, account: { id: "a4", name: "admin", admin: false, servers: { survival: "moderator" }, ownPassword: true } }));
  demote();
  await screen.findByRole("heading", { name: "Servers" });
  expect(path()).toBe("/servers");
  cleanup();

  useStore.setState({ session: null, servers: [], loaded: false });
  open("/account");
  await vi.waitFor(() => tabs());
  demote();
  await vi.waitFor(() => expect(screen.queryByRole("navigation", { name: "Account" })).toBeNull());
  screen.getByRole("button", { name: "Change password" });
});
