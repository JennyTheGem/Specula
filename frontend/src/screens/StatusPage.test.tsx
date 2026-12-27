import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api } from "../api";
import i18n from "../i18n";
import { usePublicAccent } from "../publicAccent";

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

test("anyone opens the status page, and an unknown server looks like one that is off", async () => {
  as("");
  open("/status/survival");
  await screen.findByRole("heading", { name: "Survival" });
  screen.getByText("5 of 20");
  expect(screen.queryByText("Mossfox")).toBeNull();
  cleanup();
  const texts = [];
  for (const id of ["creative", "no-such-server"]) {
    const { container } = open(`/status/${id}`);
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("There is no page here"));
    texts.push(container.textContent, document.title);
    cleanup();
  }
  expect(texts.slice(0, 2)).toEqual(texts.slice(2));
});

test("the page asks every 15 seconds, rests in a hidden tab, and keeps the last state when nobody answers", async () => {
  vi.useFakeTimers();
  const status = (await api.status("survival"))!;
  const ask = vi.spyOn(api, "status").mockResolvedValue(status);
  let hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  open("/status/survival");
  await pass(0);
  const before = ask.mock.calls.length;
  ask.mockResolvedValue({ ...status, online: false });
  await pass(15_000);
  expect(ask.mock.calls.length).toBe(before + 1);
  screen.getByText("Offline");

  hidden = true;
  await pass(60_000);
  expect(ask.mock.calls.length).toBe(before + 1);
  hidden = false;
  ask.mockImplementation(() => new Promise(() => {}));
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  await pass(10_000);
  screen.getByText(/^Specula cannot be reached. This is how it was/);
  screen.getByText("Offline");

  ask.mockResolvedValue(status);
  await pass(15_000);
  expect(screen.queryByText(/cannot be reached/)).toBeNull();
  screen.getByText("Online");
});

test("a map at a new address comes in a new frame, so the back button still leaves the page", async () => {
  vi.useFakeTimers();
  const status = (await api.status("survival"))!;
  const ask = vi.spyOn(api, "status").mockResolvedValue({ ...status, map: "/a.html" });
  open("/status/survival");
  await act(() => vi.advanceTimersByTimeAsync(0));
  const frame = screen.getByTitle("Map of Survival");
  ask.mockResolvedValue({ ...status, map: "/b.html" });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(screen.getByTitle("Map of Survival").getAttribute("src")).toBe("/b.html");
  expect(frame.isConnected).toBe(false);
});

test("the focus starts on the heading, and goes back there when the map in use is gone", async () => {
  vi.useFakeTimers();
  const status = (await api.status("survival"))!;
  const ask = vi.spyOn(api, "status").mockRejectedValue(new Error("no"));
  open("/status/survival");
  await act(() => vi.advanceTimersByTimeAsync(0));
  screen.getByRole("heading", { name: "Status page" });
  ask.mockResolvedValue({ ...status, map: "/a.html" });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  const heading = screen.getByRole("heading", { name: "Survival" });
  expect(document.activeElement).toBe(heading);
  screen.getByTitle("Map of Survival").focus();
  ask.mockResolvedValue({ ...status, map: null });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(document.activeElement).toBe(heading);
});

test("own texts replace the heading, whatever the server is called", async () => {
  const status = (await api.status("survival"))!;
  vi.spyOn(api, "status").mockResolvedValue({ ...status, name: "$& {{x}}", texts: { ...status.texts, en: { heading: "Hello {server}", intro: "{{y}}" } } });
  open("/status/survival");
  await screen.findByRole("heading", { name: "Hello $& {{x}}" });
  screen.getByText("{{y}}");
  screen.getAllByText("$& {{x}} is online");
});

test("the page takes the server's accent and gives it back", async () => {
  const status = (await api.status("survival"))!;
  vi.spyOn(api, "status").mockResolvedValue({ ...status, accent: "#8b5ef4" });
  const { unmount } = open("/status/survival");
  await screen.findByRole("heading", { name: "Survival" });
  expect(usePublicAccent.getState().accent).toBe("#8b5ef4");
  unmount();
  expect(usePublicAccent.getState().accent).toBeNull();
});
