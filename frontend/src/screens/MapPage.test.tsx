import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api } from "../api";
import i18n from "../i18n";
import { applyEvent, useStore } from "../store";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  as("admin");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);

test("the dashboard and the nav lead to the map, and it leads back", async () => {
  open("/servers/survival");
  expect((await screen.findByRole("link", { name: "Open the full map" })).getAttribute("href")).toBe("/map/survival");
  fireEvent.click(screen.getByRole("link", { name: "World map" }));
  await screen.findByTitle("Map of Survival");
  await vi.waitFor(() => expect(document.title).toBe("Survival - World map - Specula"));
  fireEvent.click(screen.getByRole("link", { name: "Back to the dashboard" }));
  await screen.findByRole("switch", { name: "Run Survival" });
});

test("a private map and an unknown one look the same to a stranger", async () => {
  as("");
  const texts = [];
  for (const id of ["survival", "no-such-server"]) {
    const { container } = open(`/map/${id}`);
    // The focus moves with the title, both after the heading shows.
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("There is no page here"));
    texts.push(container.textContent, document.title);
    cleanup();
  }
  expect(texts.slice(0, 2)).toEqual(texts.slice(2));
});

test("the focus stays on the page when the server stops under a map in use", async () => {
  vi.useFakeTimers();
  const ask = vi.spyOn(api, "map").mockResolvedValue({ name: "Survival", accent: null, map: "/a.html", member: true });
  open("/map/survival");
  await act(() => vi.advanceTimersByTimeAsync(0));
  screen.getByTitle("Map of Survival").focus();
  ask.mockResolvedValue({ name: "Survival", accent: null, map: null, member: true });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  screen.getByText("The map shows once the server runs.");
  expect(document.activeElement).toBe(screen.getByRole("main"));
});

test("a server without a map has no button to it", async () => {
  open("/servers/survival");
  await screen.findByRole("link", { name: "Open the full map" });
  const survival = useStore.getState().servers.find((s) => s.id === "survival")!;
  act(() => applyEvent({ type: "server", server: { ...survival, map: null } }));
  expect((screen.getByRole("button", { name: "Open the full map" }) as HTMLButtonElement).disabled).toBe(true);
});

test("the map takes the server's accent, also while it loads for someone who came from the app", async () => {
  const accent = () => document.documentElement.style.getPropertyValue("--color-accent-solid");
  open("/servers/creative");
  await screen.findByRole("link", { name: "World map" });
  const own = accent();
  expect(own).not.toBe("");
  vi.spyOn(api, "map").mockReturnValue(new Promise(() => {}));
  fireEvent.click(screen.getByRole("link", { name: "World map" }));
  await screen.findByRole("status", { name: "Loading the map" });
  expect(accent()).toBe(own);
  cleanup();
  as("");
  vi.mocked(api.map).mockResolvedValue({ name: "Creative", accent: "#8b5ef4", map: null, member: false });
  useStore.setState({ servers: [] });
  open("/map/creative");
  await screen.findByRole("heading", { name: "Creative" });
  expect(accent()).toBe(own);
});
