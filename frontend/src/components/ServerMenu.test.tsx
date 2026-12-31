import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { applyEvent, useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], running: {}, loaded: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = async (as: string) => {
  localStorage.setItem("specula-sample-session", as);
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers"] });
  render(<RouterProvider router={router} useTransitions={false} />);
  const inNav = await within(await screen.findByRole("navigation")).findByRole("link", { name: "Survival" });
  const inList = within(screen.getByRole("main")).getByRole("link", { name: /Survival/ });
  return { path: () => router.state.location.pathname, inNav, inList };
};
const menu = () => screen.findByRole("menu", { name: "Survival" });
const entries = async (on: Element) => {
  fireEvent.contextMenu(on);
  const names = within(await menu()).getAllByRole("menuitem").map((entry) => entry.textContent);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  return names;
};

test.each([
  ["admin", ["Dashboard", "Console", "Players", "Server settings", "Stop", "Restart", "Copy address", "Remove server"]],
  ["nora", ["Dashboard", "Console", "Players", "Server settings", "Stop", "Restart", "Copy address"]],
  ["mira", ["Dashboard", "Players", "Copy address"]],
  ["jonas", ["Dashboard", "Players", "Copy address"]],
])("%s gets the same menu on a server in the nav as in the list", async (as, expected) => {
  const { inNav, inList } = await open(as);
  expect(await entries(inNav)).toEqual(expected);
  expect(await entries(inList)).toEqual(expected);
});

test("an entry of the nav's menu leads there, also by keyboard", async () => {
  const { inNav, path } = await open("admin");
  inNav.focus();
  fireEvent.keyDown(inNav, { key: "F10", shiftKey: true });
  fireEvent.click(within(await menu()).getByRole("menuitem", { name: "Players" }));
  await waitFor(() => expect(path()).toBe("/servers/survival/players"));
});

const signedIn = JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() });
const onPhone = async (page = "/servers") => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("max-width"), addEventListener() {}, removeEventListener() {} }));
  localStorage.setItem("specula-sample-session", signedIn);
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [page] });
  render(<RouterProvider router={router} useTransitions={false} />);
  await waitFor(() => expect(useStore.getState().loaded).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  return { router, nav: within(await screen.findByRole("dialog")) };
};
const removeInNav = async (link: Element, name: string) => {
  fireEvent.contextMenu(link);
  fireEvent.click(within(await screen.findByRole("menu", { name })).getByRole("menuitem", { name: "Remove server" }));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove server" }));
};

test("on a phone the nav closes with the page an entry leads to, and stays closed on the way back", async () => {
  const { router, nav } = await onPhone();
  fireEvent.contextMenu(nav.getByRole("link", { name: "Survival" }));
  fireEvent.click(within(await menu()).getByRole("menuitem", { name: "Players" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/servers/survival/players"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await act(() => router.navigate(-1));
  expect(router.state.location.pathname).toBe("/servers");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("removing the open server in the nav leads to the list", async () => {
  const { router, nav } = await onPhone("/servers/modded/players");
  await removeInNav(nav.getByRole("link", { name: "Modded" }), "Modded");
  await waitFor(() => expect(router.state.location.pathname).toBe("/servers"), { timeout: 5000 });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Servers" })));
});

test("removing another server in the nav keeps the page and the focus in the nav", async () => {
  const { router, nav } = await onPhone("/servers/survival");
  const link = nav.getByRole("link", { name: "Modded" });
  await removeInNav(link, "Modded");
  await waitFor(() => expect(link.isConnected).toBe(false), { timeout: 5000 });
  await waitFor(() => expect(document.activeElement).toBe(nav.getAllByRole("link")[0]));
  expect(router.state.location.pathname).toBe("/servers/survival");
});

test("a server that leaves while its menu is open leaves the focus in the nav", async () => {
  const { nav } = await onPhone("/settings");
  const link = nav.getByRole("link", { name: "Survival" });
  link.focus();
  fireEvent.keyDown(link, { key: "F10", shiftKey: true });
  await menu();
  act(() => applyEvent({ type: "removed", serverId: "survival" }));
  await waitFor(() => expect(document.activeElement).toBe(nav.getAllByRole("link")[0]));
});
