import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "./App";
import { api, NotBuiltError } from "./api";
import ChatPreview from "./components/ChatPreview";
import AnnounceSection from "./components/settings/AnnounceSection";
import { chatLines, STANDARD, STANDARD_STEPS, type Announce } from "./countdown";
import i18n from "./i18n";
import { applyEvent, useStore } from "./store";

const survival = () => useStore.getState().servers.find((s) => s.id === "survival")!;
const open = (at = "/servers/survival") => render(<MemoryRouter initialEntries={[at]}><App /></MemoryRouter>);
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
// The first render can take over a second on a busy machine.
const ready = () => screen.findByRole("switch", { name: "Run Survival" }, { timeout: 5000 });

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  useStore.setState({ session: null });
});
afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.setItem("specula-sample-session", "admin");
  await api.cancelPlan("survival").catch(() => {});
});

test("a restart with players starts a countdown with a message, and Cancel ends it without losing focus", async () => {
  open();
  await ready();
  press("Restart");
  const dialog = within(await screen.findByRole("dialog", { name: "Restart Survival?" }));
  fireEvent.click(dialog.getByRole("radio", { name: "15 minutes" }));
  fireEvent.change(dialog.getByLabelText("Message for the chat"), { target: { value: "New spawn" } });
  await dialog.findByText("[Server] Server restart in 15 minutes");
  dialog.getByText("[Server] New spawn");
  dialog.getByText("[Server] 3, 2, 1");
  fireEvent.click(dialog.getByRole("button", { name: "Start countdown" }));
  await vi.waitFor(() => expect(survival().countdown).toMatchObject({ action: "restart", message: "New spawn" }));
  await screen.findByText(/^Restart in 1(5:00|4:59)$/);
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  const cancel = screen.getByRole("button", { name: "Cancel countdown" });
  cancel.focus();
  fireEvent.click(cancel);
  await vi.waitFor(() => expect(survival().countdown).toBeNull());
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Survival"));
});

test("it starts on 5 minutes, and Right away restarts without a message or a countdown", async () => {
  const restart = vi.spyOn(api, "restart").mockResolvedValue();
  const plan = vi.spyOn(api, "plan");
  open();
  await ready();
  press("Restart");
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByRole("radio", { name: "5 minutes" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(dialog.getByRole("radio", { name: "Right away" }));
  expect(dialog.queryByLabelText("Message for the chat")).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "Restart now" }));
  expect(restart).toHaveBeenCalledWith("survival");
  expect(plan).not.toHaveBeenCalled();
});

test("with nobody online it runs without asking", async () => {
  const restart = vi.spyOn(api, "restart").mockResolvedValue();
  open();
  await ready();
  act(() => applyEvent({ type: "server", server: { ...survival(), online: [] } }));
  press("Restart");
  expect(restart).toHaveBeenCalledWith("survival");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("while nobody knows who plays, a server that runs asks first and one that starts does not", async () => {
  const stop = vi.spyOn(api, "stop").mockResolvedValue();
  open();
  await ready();
  act(() => applyEvent({ type: "server", server: { ...survival(), online: [], onlineKnown: false } }));
  // At once: the sample sends its own news.
  fireEvent.click(screen.getByRole("switch", { name: "Run Survival" }));
  const dialog = within(screen.getByRole("dialog"));
  dialog.getByText("It is not known yet who is playing.");
  expect(stop).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  act(() => applyEvent({ type: "server", server: { ...survival(), state: "starting", online: [], onlineKnown: false } }));
  fireEvent.click(screen.getByRole("button", { name: /Stop/ }));
  expect([stop.mock.calls.length, screen.queryByRole("dialog")]).toEqual([1, null]);
});

test("a version without countdowns only offers right away", async () => {
  vi.spyOn(api, "announce").mockRejectedValue(new NotBuiltError());
  const restart = vi.spyOn(api, "restart").mockResolvedValue();
  open();
  await ready();
  press("Restart");
  const dialog = within(await screen.findByRole("dialog"));
  dialog.getByText(/players are online and will be disconnected/);
  const now = await dialog.findByRole("button", { name: "Restart now" });
  expect([dialog.queryByRole("radio"), dialog.queryByLabelText("Message for the chat")]).toEqual([null, null]);
  expect(document.activeElement).not.toBe(document.body);
  fireEvent.click(now);
  expect(restart).toHaveBeenCalledWith("survival");
});

test("the server list shows the time left", async () => {
  await api.plan("survival", "restart", 600, "");
  open("/servers");
  await screen.findByText(/^Restart in (10:00|9:5\d)$/);
});

test("while one is running, only right away is offered", async () => {
  open();
  await ready();
  await act(() => api.plan("survival", "restart", 600, ""));
  press("Back up now");
  const dialog = within(await screen.findByRole("dialog"));
  dialog.getByText(/A countdown is running/);
  expect(dialog.queryByRole("radio")).toBeNull();
  dialog.getByRole("button", { name: "Back up now" });
});

test("a countdown from someone else closes the question, so its button never turns into right away", async () => {
  open();
  await ready();
  press("Restart");
  const dialog = within(await screen.findByRole("dialog"));
  dialog.getByRole("button", { name: "Start countdown" });
  await act(() => api.plan("survival", "stop", 600, ""));
  expect(screen.queryByRole("button", { name: "Restart now" })).toBeNull();
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(survival()).toMatchObject({ state: "online", countdown: { action: "stop" } });
});

test("with nobody online it still asks before it ends a countdown", async () => {
  const restart = vi.spyOn(api, "restart").mockResolvedValue();
  await api.plan("survival", "stop", 600, "");
  open();
  await ready();
  act(() => applyEvent({ type: "server", server: { ...survival(), online: [] } }));
  press("Restart");
  within(await screen.findByRole("dialog")).getByText(/A countdown is running/);
  expect(restart).not.toHaveBeenCalled();
});

test("a message that is only a number stays at the top of the preview", () => {
  render(<ChatPreview language="en" lines={chatLines(STANDARD, "restart", 300, "300")} />);
  expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
    "5:00[Server] Server restart in 5 minutes",
    "5:00[Server] 300",
    "1:00[Server] Server restart in 1 minute",
    "0:10[Server] Server restart in 10 seconds",
    "0:03[Server] 3, 2, 1",
  ]);
});

test("the question goes away when the server stops, and does not come back", async () => {
  open();
  await ready();
  press("Restart");
  await screen.findByRole("dialog");
  const before = survival();
  act(() => applyEvent({ type: "server", server: { ...before, state: "crashed", online: [] } }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  act(() => applyEvent({ type: "server", server: before }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a helper sees the countdown, but cannot cancel it", async () => {
  await api.plan("survival", "restart", 600, "New spawn");
  localStorage.setItem("specula-sample-session", "jonas");
  open();
  await screen.findByText(/^Restart in \d+:\d\d$/);
  screen.getByText("New spawn");
  expect(screen.queryByRole("button", { name: "Cancel countdown" })).toBeNull();
});

test("the settings add and remove steps, and go back to the standard", () => {
  let last: Announce = STANDARD;
  function Page() {
    const [value, setValue] = useState(STANDARD);
    last = value;
    return <AnnounceSection values={value} onChange={(patch) => setValue({ ...value, ...patch })} />;
  }
  render(<Page />);
  press("Remove 15 minutes");
  expect(last.steps).toEqual([1800, 60, 10, 3, 2, 1]);
  press("Add a time");
  fireEvent.click(screen.getByRole("menuitem", { name: "5 minutes" }));
  expect(last.steps).toEqual([1800, 300, 60, 10, 3, 2, 1]);
  press("Back to standard");
  expect(last.steps).toEqual(STANDARD_STEPS);
  fireEvent.change(screen.getByLabelText("At the start"), { target: { value: "Watch out, {action} in {time}" } });
  screen.getByText("Watch out, restart in 30 minutes");
});

test("a countdown with odd seconds is announced in whole minutes", () => {
  expect(chatLines(STANDARD, "restart", 643, "")[0]).toEqual({ left: 643, text: "Server restart in 11 minutes" });
});
