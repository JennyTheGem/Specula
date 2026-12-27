import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "./App";
import { api as appApi } from "./api";
import { createSampleApi } from "./api/sample";
import { createSampleDev } from "./api/sampleDev";
import type { Server } from "./api/types";
import i18n from "./i18n";
import { applyEvent, useStore } from "./store";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  as("admin");
  useStore.setState({ session: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// What an account gets when it connects now, as after a reload of the page.
function look(api: ReturnType<typeof createSampleApi>, name = "admin") {
  as(name);
  const servers = new Map<string, Server>();
  const stop = api.connect((e) => void (e.type === "server" && servers.set(e.server.id, e.server)));
  stop();
  as("admin");
  return (id: string) => servers.get(id)!;
}

test("a server says it is being backed up until the copy is done, to admins only", async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  const api = createSampleApi();
  const done = api.createBackup("survival");
  expect(look(api)("survival").backingUp).toBe(true);
  expect(look(api, "mira")("survival").backingUp).toBe(false);
  await vi.advanceTimersByTimeAsync(20_000);
  await done;
  expect(look(api)("survival").backingUp).toBe(false);
});

test("a stopped server cannot be removed while it is backed up, and a failed backup ends it", async () => {
  vi.useFakeTimers();
  const api = createSampleApi();
  // The copy breaks as it is written down.
  api.connect((e) => {
    if (e.type === "server" && e.server.id === "modded" && e.server.backups.length) throw new Error("disk full");
  });
  const done = api.createBackup("modded").catch((error: Error) => error.message);
  await expect(api.removeServer("modded")).rejects.toThrow("not stopped");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await done).toBe("disk full");
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  expect(look(api)("modded").backingUp).toBe(false);
});

const backingUp = (id: string) => {
  const server = useStore.getState().servers.find((s) => s.id === id)!;
  act(() => applyEvent({ type: "server", server: { ...server, backingUp: true } }));
};

test("the backups pane shows it from the server, and takes no second backup", async () => {
  render(<MemoryRouter initialEntries={["/servers/modded"]}><App /></MemoryRouter>);
  const button = await screen.findByRole("button", { name: "Back up now" });
  expect(screen.queryByText("Backing up")).toBeNull();
  const create = vi.spyOn(appApi, "createBackup");
  backingUp("modded");
  screen.getByText("Backing up");
  // The reason, and the dashed icon.
  fireEvent.focus(button);
  expect(button.querySelector("[stroke-dasharray]")).not.toBeNull();
  expect(button.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(button);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(create).not.toHaveBeenCalled();
});

test("a first backup that is running replaces the line that there is none", async () => {
  render(<MemoryRouter initialEntries={["/servers/modded"]}><App /></MemoryRouter>);
  await screen.findByText("No backups yet.");
  backingUp("modded");
  expect(screen.queryByText("No backups yet.")).toBeNull();
});

test("the servers page says it beside the state and keeps the server", async () => {
  render(<MemoryRouter initialEntries={["/"]}><App /></MemoryRouter>);
  await screen.findByRole("button", { name: "Remove Modded" });
  backingUp("modded");
  const remove = screen.getByRole("button", { name: "Modded cannot be removed during a backup" });
  expect(remove.getAttribute("aria-disabled")).toBe("true");
  expect(screen.getByText(/backing up$/).textContent).toMatch(/^Crashed .*, backing\sup$/);
  fireEvent.contextMenu(remove);
  const entry = await vi.waitFor(() => document.querySelector(".beyMenu__item--danger")!.closest("[role=menuitem]")!);
  expect(entry.textContent).toBe("Remove server");
  expect(entry.getAttribute("aria-disabled")).toBe("true");
  expect(screen.getByRole("menuitem", { name: "Start" }).getAttribute("aria-disabled")).toBe("true");
});

test.each(["/", "/servers/modded", "/servers/modded/console"])("the power switch on %s spins and starts nothing during a backup, and the state says why", async (page) => {
  render(<MemoryRouter initialEntries={[page]}><App /></MemoryRouter>);
  const power = await screen.findByRole("switch", { name: "Run Modded" });
  const start = vi.spyOn(appApi, "start");
  backingUp("modded");
  expect(power.getAttribute("aria-busy")).toBe("true");
  fireEvent.click(power);
  expect(start).not.toHaveBeenCalled();
  expect(screen.getByText(/, backing up$/).textContent).toMatch(/^Crashed/);
});

test("the dev tools start a backup past the rights, and not a second one", async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  const { api, dev } = createSampleDev();
  dev.lookAs("helper");
  const modded = () => dev.servers().find((s) => s.id === "modded")!;
  const before = modded().backups.length;
  expect(dev.triggers.backup.when(modded())).toBe(true);
  dev.triggers.backup.run(modded());
  expect(modded().backingUp).toBe(true);
  expect(dev.triggers.backup.when(modded())).toBe(false);
  await expect(api.createBackup("modded")).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(modded().backups.length).toBe(before + 1);
  expect(modded().backingUp).toBe(false);
});
