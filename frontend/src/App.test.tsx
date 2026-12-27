import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "./App";
import i18n from "./i18n";
import { applyEvent, useStore } from "./store";

const state = (id: string) => useStore.getState().servers.find((s) => s.id === id)?.state;

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("stopping a server with players asks first, cancel leaves it running", async () => {
  render(<MemoryRouter initialEntries={["/servers/survival"]}><App /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("switch", { name: "Run Survival" }));
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(state("survival")).toBe("online");

  fireEvent.click(screen.getByRole("switch", { name: "Run Survival" }));
  fireEvent.click(await screen.findByRole("button", { name: "Stop" }));
  await vi.waitFor(() => expect(state("survival")).toBe("stopping"));
});

test("the nav folds from six servers on and keeps the open one in sight", async () => {
  render(<MemoryRouter initialEntries={["/servers/s6"]}><App /></MemoryRouter>);
  await screen.findByRole("link", { name: "Modded" });
  const [first] = useStore.getState().servers;
  const add = (n: number) => act(() => applyEvent({ type: "server", server: { ...first, id: `s${n}`, name: `Extra ${n}` } }));
  add(4);
  add(5);
  expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
  add(6);
  add(7);
  expect(screen.queryByRole("link", { name: "Extra 6" })).not.toBeNull();
  expect(screen.queryByRole("link", { name: "Extra 7" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "2 more" }));
  expect(screen.queryByRole("link", { name: "Extra 7" })).not.toBeNull();
});

test("focus stays on the board when the pressed row, or its whole pane, goes away", async () => {
  render(<MemoryRouter initialEntries={["/servers/survival"]}><App /></MemoryRouter>);
  const press = async (name: string) => {
    const button = await screen.findByRole("button", { name });
    button.focus();
    fireEvent.click(button);
  };
  await press("Remove PixelPaula");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Whitelist"));
  await press("Accept Haselmaus");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Wants to join"));
  await press("Decline redstone_rike");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Whitelist"));
});

test("a server removed while its page is open leaves focus and title in place", async () => {
  render(<MemoryRouter initialEntries={["/servers/creative"]}><App /></MemoryRouter>);
  (await screen.findByRole("switch", { name: "Run Creative" })).focus();
  act(() => applyEvent({ type: "removed", serverId: "creative" }));
  await screen.findByRole("heading", { name: "This server does not exist" });
  expect(document.activeElement?.tagName).toBe("MAIN");
  expect(document.title).toBe("This server does not exist - Specula");
});

test("a server can have the id constructor", async () => {
  render(<MemoryRouter initialEntries={["/servers/constructor"]}><App /></MemoryRouter>);
  await screen.findByRole("link", { name: "Modded" });
  const [first] = useStore.getState().servers;
  act(() => applyEvent({ type: "server", server: { ...first, id: "constructor", name: "Constructor" } }));
  expect(screen.queryByRole("switch", { name: "Run Constructor" })).not.toBeNull();
  const line = { level: "info", message: "hello", time: "12:00:00", source: "main" } as const;
  act(() => applyEvent({ type: "log", serverId: "constructor", lines: [line] }));
  expect(useStore.getState().logs.constructor).toEqual([line]);
});

test("a sign-up link needs no session, checks the name and ends in a thank you", async () => {
  localStorage.setItem("specula-sample-session", "");
  render(<MemoryRouter initialEntries={["/join/demo"]}><App /></MemoryRouter>);
  const name = await screen.findByLabelText("Minecraft name");
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
  await vi.waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
  fireEvent.change(name, { target: { value: "Wandervogel" } });
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Request sent"));
});
