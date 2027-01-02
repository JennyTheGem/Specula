import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev } from "../api";
import type { Server } from "../api/types";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const openConsole = async () => {
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers/survival/console"] })} useTransitions={false} />);
  const line = await screen.findByLabelText<HTMLInputElement>("Command");
  act(() => line.focus());
  return line;
};
const people = (online: string[], change: Partial<Server> = {}) =>
  act(() => useStore.setState(({ servers }) => ({ servers: servers.map((s) => (s.id === "survival" ? { ...s, online: online.map((name) => ({ name, joinedAt: 0 })), ...change } : s)) })));
const type = (line: HTMLInputElement, value: string, inputType = "insertText") => fireEvent.input(line, { target: { value }, inputType });
/** The open list, the highlighted name with a star. An old one may still be leaving, so the field says whether it is open. */
const list = (line: HTMLInputElement) => {
  if (line.getAttribute("aria-expanded") !== "true") return null;
  const options = within(document.getElementById(line.getAttribute("aria-controls")!)!).getAllByRole("option");
  return options.map((one) => (one.id === line.getAttribute("aria-activedescendant") ? "*" : "") + one.textContent);
};
/** Whether the key was taken, and did not do what it does by itself. */
const press = (line: HTMLInputElement, key: string, more = {}) => {
  const event = createEvent.keyDown(line, { key, ...more });
  fireEvent(line, event);
  return event.defaultPrevented;
};

test("Tab takes the highlighted name, and Enter then sends the command once", async () => {
  const sent = vi.spyOn(api, "command").mockResolvedValue();
  const line = await openConsole();
  type(line, "kick mo");
  expect(list(line)).toEqual(["*Mossfox"]);
  expect(press(line, "Tab")).toBe(true);
  expect([line.value, line.selectionStart, list(line), document.activeElement]).toEqual(["kick Mossfox", 12, null, line]);
  expect(press(line, "Tab")).toBe(false);
  await act(async () => void fireEvent.submit(line.form!));
  expect(sent.mock.calls).toEqual([["survival", "kick Mossfox"]]);
  expect(line.value).toBe("");
});

test("a name in the middle of the line replaces its whole word, and the cursor lands behind it", async () => {
  const line = await openConsole();
  fireEvent.input(line, { target: { value: "tp mos Kupferkessel", selectionStart: 5, selectionEnd: 5 }, inputType: "insertText" });
  expect(list(line)).toEqual(["*Mossfox"]);
  press(line, "Tab");
  expect([line.value, line.selectionStart, line.selectionEnd]).toEqual(["tp Mossfox Kupferkessel", 10, 10]);
});

test("Enter sends what was typed while the list is open, also a name nobody knows", async () => {
  const sent = vi.spyOn(api, "command").mockResolvedValue();
  const line = await openConsole();
  type(line, "kick mo");
  expect(list(line)).not.toBeNull();
  expect(press(line, "Enter")).toBe(false);
  await act(async () => void fireEvent.submit(line.form!));
  expect(list(line)).toBeNull();
  type(line, "kick Nobody1");
  expect(list(line)).toBeNull();
  await act(async () => void fireEvent.submit(line.form!));
  expect(sent.mock.calls.map(([, command]) => command)).toEqual(["kick mo", "kick Nobody1"]);
});

test("a completed name in a dangerous command still asks first", async () => {
  const sent = vi.spyOn(api, "command").mockResolvedValue();
  const line = await openConsole();
  type(line, "op mo");
  press(line, "Tab");
  fireEvent.submit(line.form!);
  const question = within(await screen.findByRole("alertdialog", { name: "Send op Mossfox to Survival?" }));
  expect(sent).not.toHaveBeenCalled();
  await act(async () => void fireEvent.click(question.getByRole("button", { name: "Send" })));
  await waitFor(() => expect(sent.mock.calls).toEqual([["survival", "op Mossfox"]]));
});

test("arrows move in an open list, and bring back older commands while it is closed, which opens none", async () => {
  vi.spyOn(api, "command").mockResolvedValue();
  const line = await openConsole();
  type(line, "kick m");
  await act(async () => void fireEvent.submit(line.form!));
  people(["Alex", "Alina"], { whitelist: ["Alfred"] });
  type(line, "kick al");
  expect(list(line)).toEqual(["*Alex", "Alina", "Alfred"]);
  press(line, "ArrowDown");
  expect(list(line)).toEqual(["Alex", "*Alina", "Alfred"]);
  press(line, "ArrowUp");
  press(line, "ArrowUp");
  expect(list(line)).toEqual(["Alex", "Alina", "*Alfred"]);
  expect(line.value).toBe("kick al");
  expect(press(line, "Escape")).toBe(true);
  expect([line.value, list(line), press(line, "Escape"), press(line, "Tab")]).toEqual(["kick al", null, false, false]);
  press(line, "ArrowUp");
  expect([line.value, list(line)]).toEqual(["kick m", null]);
});

test("only typing and deleting open it, and Shift+Tab, an IME, leaving and a moved cursor never take a name", async () => {
  const sent = vi.spyOn(api, "command").mockRejectedValue(new ApiError("noLine"));
  const line = await openConsole();
  for (const kind of ["insertFromPaste", "historyUndo", "insertFromDrop"]) {
    type(line, "");
    type(line, "kick mo", kind);
    expect(list(line), kind).toBeNull();
  }
  for (const kind of ["insertCompositionText", "deleteContentBackward"]) {
    type(line, "");
    type(line, "kick mo", kind);
    expect(list(line), kind).toEqual(["*Mossfox"]);
  }
  expect([press(line, "Tab", { shiftKey: true }), press(line, "Tab", { keyCode: 229 }), press(line, "ArrowUp", { isComposing: true })]).toEqual([false, false, false]);
  expect([line.value, list(line)]).toEqual(["kick mo", ["*Mossfox"]]);
  line.setSelectionRange(0, 0);
  fireEvent.select(line);
  expect(list(line)).toBeNull();
  type(line, "kick mos");
  expect(list(line)).not.toBeNull();
  act(() => line.blur());
  expect(list(line)).toBeNull();
  // Given back after it failed.
  act(() => line.focus());
  type(line, "kick moss");
  await act(async () => void fireEvent.submit(line.form!));
  expect([sent.mock.calls.length, line.value, list(line)]).toEqual([1, "kick moss", null]);
});

test("a tap takes the name and leaves the focus in the field", async () => {
  const line = await openConsole();
  type(line, "kick mo");
  const row = screen.getByRole("option", { name: "Mossfox" });
  const down = createEvent.mouseDown(row);
  fireEvent(row, down);
  fireEvent.click(row);
  expect([down.defaultPrevented, line.value, list(line), document.activeElement]).toEqual([true, "kick Mossfox", null, line]);
});

test("the open list follows who is there, and closes for good with the last one or the server", async () => {
  const line = await openConsole();
  people(["Alex", "Alina"], { whitelist: [] });
  type(line, "kick al");
  press(line, "ArrowDown");
  people(["Albert", "Alex", "Alina"]);
  expect(list(line)).toEqual(["Albert", "Alex", "*Alina"]);
  people(["Albert", "Alex"]);
  expect(list(line)).toEqual(["*Albert", "Alex"]);
  people([]);
  expect(list(line)).toBeNull();
  people(["Alex"]);
  expect(list(line)).toBeNull();
  type(line, "kick ale");
  expect(list(line)).toEqual(["*Alex"]);
  people(["Alex"], { state: "stopping" });
  expect(list(line)).toBeNull();
  people(["Alex"], { state: "online" });
  expect([line.value, list(line)]).toEqual(["kick ale", null]);
});

test("a screen reader hears once how many names there are, in its language", async () => {
  const line = await openConsole();
  people(["Alex", "Alina", "Anton"], { whitelist: [] });
  const said: string[] = [];
  const watch = new MutationObserver(() => {
    for (const one of document.querySelectorAll("[aria-live]")) if (/^\d name|^\d Name/.test(one.textContent.trim()) && said.at(-1) !== one.textContent.trim()) said.push(one.textContent.trim());
  });
  watch.observe(document.body, { subtree: true, childList: true, characterData: true });
  // Its own clock: on a slow computer the pause would be over between two letters.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  type(line, "kick a");
  expect(list(line)).toHaveLength(3);
  act(() => void vi.advanceTimersByTime(400));
  type(line, "kick al");
  act(() => void vi.advanceTimersByTime(1000));
  await vi.waitFor(() => expect(said).toEqual(["2 names"]));
  await act(() => i18n.changeLanguage("de"));
  type(line, "kick ale");
  act(() => void vi.advanceTimersByTime(1000));
  await vi.waitFor(() => expect(said.at(-1)).toBe("1 Name"));
  watch.disconnect();
});
