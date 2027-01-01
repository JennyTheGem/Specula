/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api } from "../api";
import { SAMPLE_ICON } from "../api/sampleIcon";
import i18n from "../i18n";
import { useStore } from "../store";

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
  const ask = vi.spyOn(api, "map").mockResolvedValue({ name: "Survival", accent: null, icon: null, map: "/a.html" });
  open("/map/survival");
  await act(() => vi.advanceTimersByTimeAsync(0));
  screen.getByTitle("Map of Survival").focus();
  ask.mockResolvedValue({ name: "Survival", accent: null, icon: null, map: null });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  screen.getByText("The map shows once the server runs.");
  expect(document.activeElement).toBe(screen.getByRole("main"));
});

test("signed in it is the same page without the nav, also while the map is private", async () => {
  open("/map/survival");
  expect((await screen.findByTitle("Map of Survival")).getAttribute("src")).toContain("players");
  await vi.waitFor(() => expect(document.title).toBe("Survival - World map - Specula"));
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
});

test("the bar shows the server's icon in the place of the logo, and the logo without one", async () => {
  const bar = () => [...document.querySelectorAll(".mapPage header img")].map((img) => img.getAttribute("src"));
  open("/map/survival");
  await screen.findByRole("heading", { name: "Survival" });
  expect(bar()).toEqual([SAMPLE_ICON]);
  // One that does not load leaves the letters.
  fireEvent.error(document.querySelector(".mapPage header img")!);
  expect(bar()).toEqual([]);
  expect(document.querySelector(".mapPage header .beyAvatar")!.textContent).toBe("S");
  cleanup();
  open("/map/creative");
  await screen.findByRole("heading", { name: "Creative" });
  expect(bar()).toEqual(["/specula.svg"]);
  expect(document.querySelector(".mapPage header .beyAvatar")).toBeNull();
});

test("what stands there while it loads is as wide as its margin leaves", () => {
  const css = readFileSync(join(import.meta.dirname, "mapPage.css"), "utf8");
  expect(css.split(".mapPage > main > :not(.map, p) {")[1].split("}")[0]).toContain("inline-size: auto;");
});

test("the map takes the server's accent, also while it loads for someone who came from the app", async () => {
  const accent = () => document.documentElement.style.getPropertyValue("--color-accent-solid");
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers/creative"] });
  render(<RouterProvider router={router} />);
  await screen.findByRole("link", { name: "World map" });
  const own = accent();
  expect(own).not.toBe("");
  vi.spyOn(api, "map").mockReturnValue(new Promise(() => {}));
  // Its Open link in the server settings leads here.
  await act(() => router.navigate("/map/creative"));
  await screen.findByRole("status", { name: "Loading the map" });
  expect(accent()).toBe(own);
  cleanup();
  as("");
  vi.mocked(api.map).mockResolvedValue({ name: "Creative", accent: "#8b5ef4", icon: null, map: null });
  useStore.setState({ servers: [] });
  open("/map/creative");
  await screen.findByRole("heading", { name: "Creative" });
  expect(accent()).toBe(own);
});
