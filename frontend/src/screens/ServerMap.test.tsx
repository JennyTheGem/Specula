import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import i18n from "../i18n";
import { applyEvent, useStore } from "../store";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("scrollTo", () => {});
  await i18n.changeLanguage("en");
  as("admin");
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function open(path: string) {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}
const survival = () => useStore.getState().servers.find((s) => s.id === "survival")!;
const entry = () => within(screen.getByRole("navigation")).getByRole("link", { name: "World map" });

test("the nav and the dashboard lead to the map beside the nav, and back returns", async () => {
  const router = open("/servers/survival");
  const full = await screen.findByRole("link", { name: "Open the full map" });
  expect(full.getAttribute("href")).toBe("/servers/survival/map");
  expect(entry().getAttribute("aria-current")).toBeNull();
  fireEvent.click(entry());
  await screen.findByRole("heading", { level: 1, name: "World map" });
  screen.getByTitle("Map of Survival");
  expect(router.state.location.pathname).toBe("/servers/survival/map");
  expect(entry().getAttribute("aria-current")).toBe("page");
  await vi.waitFor(() => expect(document.title).toBe("World map - Survival - Specula"));
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  await act(() => router.navigate(-1));
  await screen.findByRole("switch", { name: "Run Survival" });
});

test.each([["mira", "modded"], ["jonas", "creative"]])("%s opens the map of a server with a role, and not the one of %s", async (name, other) => {
  as(name);
  const router = open("/servers/survival/map");
  await screen.findByTitle("Map of Survival");
  await act(() => router.navigate(`/servers/${other}/map`));
  await screen.findByRole("heading", { level: 1, name: "This server does not exist" });
});

test("signed out it leads to the sign in", async () => {
  as("");
  const router = open("/servers/survival/map");
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/login"));
});

test("a map in use that goes away leaves the focus on the page", async () => {
  open("/servers/survival/map");
  (await screen.findByTitle("Map of Survival")).focus();
  act(() => applyEvent({ type: "server", server: { ...survival(), map: null } }));
  screen.getByText("The map shows once the server runs.");
  expect(document.activeElement).toBe(screen.getByRole("main"));

  act(() => applyEvent({ type: "server", server: { ...survival(), map: "/sample-map.html?survival" } }));
  screen.getByTitle("Map of Survival").focus();
  act(() => applyEvent({ type: "removed", serverId: "survival" }));
  screen.getByRole("heading", { level: 1, name: "This server does not exist" });
  expect(document.activeElement).toBe(screen.getByRole("main"));
});

test("a session that ends under the map leads to the sign in, which says so", async () => {
  const router = open("/servers/survival/map");
  await screen.findByTitle("Map of Survival");
  act(() => applyEvent({ type: "ended" }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  expect(screen.queryByTitle("Map of Survival")).toBeNull();
});

test("a server without a map has no button to it", async () => {
  open("/servers/survival");
  await screen.findByRole("link", { name: "Open the full map" });
  act(() => applyEvent({ type: "server", server: { ...survival(), map: null } }));
  expect((screen.getByRole("button", { name: "Open the full map" }) as HTMLButtonElement).disabled).toBe(true);
});
