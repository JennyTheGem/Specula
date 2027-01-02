import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev, type Server } from "../api";
import App from "../App";
import { setClock } from "../clock";
import i18n from "../i18n";
import { applyEvent, useStore } from "../store";
import { toast } from "./beyond/primitives/toast";
import { getToasts } from "./beyond/primitives/toast/toastQueue";

const EMPTY = { session: null, servers: [], real: [], waiting: [], running: {}, turns: new Map(), loaded: false, lost: false };
beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  toast.clear();
  useStore.setState(EMPTY);
  // The page gets every server once, after that only tell changes one.
  const { connect } = api;
  vi.spyOn(api, "connect").mockImplementation((onEvent) => (connect(onEvent)(), () => {}));
});
afterEach(() => {
  cleanup();
  setClock(Date.now());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(as: string) {
  localStorage.setItem("specula-sample-session", as);
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers/survival"] })} useTransitions={false} />);
  await screen.findByRole("heading", { level: 1, name: "Survival" });
}
const real = () => useStore.getState().real.find(({ id }) => id === "survival")!;
const tell = (patch: Partial<Server>) => act(() => applyEvent({ type: "server", server: { ...real(), ...patch } }));
const crash = (left: number | null, patch: Partial<Server> = {}) => tell({ state: "crashed", since: Date.now(), online: [], nextTryAt: left === null ? null : Date.now() + left, ...patch });
const timer = () => screen.queryByRole("timer")?.textContent ?? null;
const pane = () => within(screen.getByRole("region", { name: "Controls" }));
const alerts = () => pane().queryAllByRole("alert").flatMap(({ textContent }) => textContent || []);
const keepOff = () => screen.queryByRole("button", { name: "Keep it off" });
const said = () => getToasts().map(({ message }) => message);
const status = () => pane().getAllByRole("status").map(({ textContent }) => textContent).filter((text) => text?.startsWith("Survival"));

test.each([["admin", true], ["mira", false], ["jonas", false]] as const)("%s reads exactly one of: it waits, the switch is off, it stays down", async (as, manage) => {
  await open(as);
  expect([timer(), alerts()]).toEqual([null, []]);
  crash(10_000);
  expect([timer(), alerts(), keepOff() !== null]).toEqual(["Starts in 0:10", [], manage]);
  expect(status()).toEqual(["Survival crashed and starts again by itself"]);
  crash(null);
  const who = manage ? "you start" : "an owner or an admin starts";
  expect([timer(), alerts(), keepOff(), status()]).toEqual([null, [`Survival stays down until ${who} it.`], null, ["Survival crashed"]]);
  crash(null, { restartAfterCrash: false });
  expect([timer(), alerts()]).toEqual([null, [`Restart after a crash is off, so Survival stays down until ${who} it.`]]);
  tell({ state: "starting" });
  expect([timer(), alerts()]).toEqual([null, []]);
});

test("why the last try failed stands beside it, and neither says what the other does", async () => {
  await open("admin");
  crash(30_000, { trouble: "portTaken" });
  const why = "Survival did not start: another program on this machine uses its port.";
  expect([timer(), alerts()]).toEqual(["Starts in 0:30", [why]]);
  crash(null, { trouble: "portTaken" });
  expect([timer(), alerts()]).toEqual([null, [why, "Survival stays down until you start it."]]);
});

test("once the time is over it says any moment, also when it was over before the page opened", async () => {
  await open("admin");
  crash(-90_000);
  expect(timer()).toBe("Starts any moment");
  // A new note, or it counts from the last tick of the old one.
  crash(null);
  crash(700);
  expect(timer()).toBe("Starts in 0:01");
  await waitFor(() => expect(timer()).toBe("Starts any moment"), { timeout: 2000 });
});

test.each([60_000, -60_000])("with a clock that is %i ms off it counts the same", async (off) => {
  await open("admin");
  setClock(Date.now() + off);
  crash(10_000 + off);
  expect(timer()).toMatch(/^Starts in 0:(09|10)$/);
});

test("the button ends the wait once, also when the answer is slow, and the focus goes to the name", async () => {
  await open("admin");
  let answer = () => {};
  const stop = vi.spyOn(api, "stop").mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  crash(60_000);
  const button = keepOff()!;
  button.focus();
  fireEvent.click(button);
  fireEvent.click(button);
  expect([stop.mock.calls, button.getAttribute("aria-busy")]).toEqual([[["survival"]], "true"]);
  tell({ nextTryAt: null });
  await act(async () => answer());
  await waitFor(() => expect(document.activeElement?.tagName).toBe("H1"));
  expect([timer(), alerts(), said()]).toEqual([null, ["Survival stays down until you start it."], []]);
});

test.each([
  ["failed", "That did not work, so Survival may still start again"],
  ["busy", "Something else is happening to Survival right now. Try again in a moment."],
  ["unreachable", "Could not reach Specula. Try again."],
  ["forbidden", "Your role does not allow that any more."],
  ["unknown", "Survival is gone, or you have no role there any more."],
] as const)("when ending the wait fails with %s it counts on and says so", async (code, text) => {
  await open("admin");
  vi.spyOn(api, "stop").mockRejectedValue(new ApiError(code));
  crash(60_000);
  fireEvent.click(keepOff()!);
  await waitFor(() => expect(said()).toEqual([text]));
  expect([timer(), keepOff()!.getAttribute("aria-busy")]).toEqual(["Starts in 1:00", null]);
});

test("the switch off ends the note at once, and it is back when that failed", async () => {
  await open("admin");
  let fail = (_: Error) => {};
  vi.spyOn(api, "setRestartAfterCrash").mockImplementation(() => new Promise((_, reject) => (fail = reject)));
  crash(60_000);
  const toggle = screen.getByRole("switch", { name: "Restart after a crash" });
  fireEvent.click(toggle);
  expect([timer(), alerts()]).toEqual([null, ["Restart after a crash is off, so Survival stays down until you start it."]]);
  await act(async () => fail(new ApiError("forbidden")));
  expect([timer(), alerts(), toggle.getAttribute("aria-checked")]).toEqual(["Starts in 1:00", [], "true"]);
  // Trying again cannot help.
  expect([said(), getToasts()[0].action]).toEqual([["Your role does not allow that any more."], undefined]);
});

test("the switch says what it does, here and in the settings", async () => {
  await open("admin");
  const hint = () => document.getElementById(screen.getByRole("switch", { name: "Restart after a crash" }).getAttribute("aria-describedby")!)?.textContent;
  const text = hint();
  expect(text).toMatch(/^Up to three tries.*\/stop in the game/);
  fireEvent.click(screen.getByRole("link", { name: "Server settings" }));
  await screen.findByLabelText("Name");
  expect(hint()).toBe(text);
});
