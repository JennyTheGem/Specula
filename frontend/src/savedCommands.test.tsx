import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "./api";
import { createSample } from "./api/sample";
import type { Server } from "./api/types";
import App from "./App";
import i18n from "./i18n";
import { commandProblem, MAX_COMMANDS } from "./savedCommands";
import { useStore } from "./store";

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
  vi.unstubAllGlobals();
});

const open = (server: string) => render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [`/servers/${server}/console`] })} useTransitions={false} />);
const commandsOf = (id: string) => useStore.getState().servers.find((s) => s.id === id)!.commands;

test("what can be saved: a short name of its own and one line, at most 12", () => {
  const saved = [{ id: "c1", name: "Day" }];
  const check = (name: string, command: string, id?: string, list = saved) => commandProblem(list, { id, name, command });
  expect(check("Night", "/time set night")).toBeNull();
  expect(check("Day", "list", "c1")).toBeNull();
  expect([check(" ", "list"), check("x".repeat(25), "list"), check("day", "list")]).toEqual(["name", "name", "taken"]);
  expect([check("A", " / "), check("A", "say a\nstop"), check("A", "x".repeat(1001))]).toEqual(["command", "command", "command"]);
  const full = Array.from({ length: MAX_COMMANDS }, (_, i) => ({ id: `c${i}`, name: `n${i}` }));
  expect(check("A", "list", undefined, full)).toBe("full");
  expect(check("A", "list", "c3", full)).toBeNull();
  expect(check("A", "list", "gone")).toBe("gone");
});

test("only someone with the console gets the commands or changes them", async () => {
  const { api } = createSample();
  localStorage.setItem("specula-sample-session", "mira");
  let survival: Server | undefined;
  api.connect((e) => void (e.type === "server" && e.server.id === "survival" && (survival = e.server)))();
  expect(survival!.commands).toEqual([]);
  await expect(api.saveCommand("survival", { name: "A", command: "list" })).rejects.toThrow("Not allowed");
  await expect(api.removeCommand("survival", "c1")).rejects.toThrow("Not allowed");
});

test("a click runs the command like a typed one, a stopped server takes none", async () => {
  const sent = vi.spyOn(api, "command");
  open("survival");
  await act(async () => void fireEvent.click(await screen.findByRole("button", { name: "Who is on" })));
  expect(sent.mock.calls).toEqual([["survival", "list"]]);
  // Arrow up finds it again, as a typed one.
  const line = screen.getByLabelText<HTMLInputElement>("Command");
  fireEvent.keyDown(line, { key: "ArrowUp" });
  expect(line.value).toBe("list");
  act(() => dev!.reset());
  cleanup();
  useStore.setState({ session: null, servers: [], loaded: false });
  await api.saveCommand("creative", { name: "Off", command: "list" });
  sent.mockClear();
  open("creative");
  const off = await screen.findByRole("button", { name: "Off" });
  expect(off.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(off);
  expect(sent).not.toHaveBeenCalled();
  sent.mockRestore();
});

test("the first one is added from the command line, then edited and removed", async () => {
  open("modded");
  const line = await screen.findByLabelText<HTMLInputElement>("Command");
  expect(screen.queryByRole("group", { name: "Saved commands" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save a command" }));
  const form = within(await screen.findByRole("dialog", { name: "Save a command" }));
  fireEvent.click(form.getByRole("button", { name: "Save" }));
  form.getByText("Give it a name");
  fireEvent.change(form.getByLabelText("Name on the button"), { target: { value: " Day " } });
  fireEvent.change(form.getByLabelText("Command"), { target: { value: "/time set day" } });
  await act(async () => void fireEvent.click(form.getByRole("button", { name: "Save" })));
  await waitFor(() => expect(commandsOf("modded")).toMatchObject([{ name: "Day", command: "time set day" }]));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // Its button is gone, the focus is not.
  await waitFor(() => expect(document.activeElement).toBe(line));

  fireEvent.click(screen.getByRole("button", { name: "Edit saved commands" }));
  const list = within(await screen.findByRole("dialog", { name: "Saved commands" }));
  fireEvent.click(list.getByRole("button", { name: "Edit Day" }));
  const edit = within(await screen.findByRole("dialog", { name: "Edit command" }));
  fireEvent.change(edit.getByLabelText("Name on the button"), { target: { value: "Noon" } });
  await act(async () => void fireEvent.click(edit.getByRole("button", { name: "Save" })));
  const again = within(await screen.findByRole("dialog", { name: "Saved commands" }));
  fireEvent.click(await again.findByRole("button", { name: "Remove Noon" }));
  const sure = within(await screen.findByRole("alertdialog", { name: "Remove Noon?" }));
  await act(async () => void fireEvent.click(sure.getByRole("button", { name: "Remove" })));
  await again.findByText("No saved commands");
});

test("a command with a slash of its own keeps it, however often it is edited or called back", async () => {
  await api.saveCommand("survival", { name: "Wand", command: "//wand" });
  const sent = vi.spyOn(api, "command");
  open("survival");
  const line = await screen.findByLabelText<HTMLInputElement>("Command");
  expect(commandsOf("survival").at(-1)).toMatchObject({ command: "/wand" });
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Wand" })));
  fireEvent.keyDown(line, { key: "ArrowUp" });
  await act(async () => void fireEvent.submit(line));
  expect(sent.mock.calls).toEqual([["survival", "/wand"], ["survival", "/wand"]]);
  sent.mockRestore();
  fireEvent.click(screen.getByRole("button", { name: "Edit saved commands" }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit Wand" }));
  const edit = within(await screen.findByRole("dialog", { name: "Edit command" }));
  fireEvent.change(edit.getByLabelText("Name on the button"), { target: { value: "Axe" } });
  await act(async () => void fireEvent.click(edit.getByRole("button", { name: "Save" })));
  await waitFor(() => expect(commandsOf("survival").at(-1)).toMatchObject({ name: "Axe", command: "/wand" }));
});

test("a menu opened without focus, as by a long press, gives it to its button", async () => {
  open("survival");
  const button = await screen.findByRole("button", { name: "Who is on" });
  fireEvent.contextMenu(button);
  fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
  const form = within(await screen.findByRole("dialog", { name: "Edit command" }));
  fireEvent.click(form.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(document.activeElement).toBe(button));
});

test("a saved form goes back at once, and Escape then closes the list for good", async () => {
  let saved = () => {};
  const save = vi.spyOn(api, "saveCommand").mockReturnValue(new Promise<void>((resolve) => (saved = resolve)));
  open("survival");
  fireEvent.click(await screen.findByRole("button", { name: "Edit saved commands" }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit Who is on" }));
  const edit = within(await screen.findByRole("dialog", { name: "Edit command" }));
  fireEvent.change(edit.getByLabelText("Name on the button"), { target: { value: "Who" } });
  fireEvent.click(edit.getByRole("button", { name: "Save" }));
  const list = await screen.findByRole("dialog", { name: "Saved commands" });
  within(list).getByRole("button", { name: "Edit Who" });
  fireEvent.keyDown(list, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await act(async () => saved());
  expect(screen.queryByRole("dialog")).toBeNull();
  save.mockRestore();
});
