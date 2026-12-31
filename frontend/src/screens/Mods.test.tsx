import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev, type Server } from "../api";
import App from "../App";
import { toast } from "../components/beyond/primitives/toast";
import { getToasts } from "../components/beyond/primitives/toast/toastQueue";
import i18n from "../i18n";
import { applyEvent, useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], real: [], waiting: [], running: {}, turns: new Map(), loaded: false, lost: false });
});
afterEach(() => {
  cleanup();
  dev!.setAnswers({ fail: false, slow: false });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const MOD = "blueprint-table-4.0.1.jar";
const open = (page: string, name = "admin", typedAt = Date.now()) => {
  localStorage.setItem("specula-sample-session", name === "admin" ? JSON.stringify({ name, admin: true, typedAt }) : name);
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [page] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return router;
};
const toggle = (name = MOD) => screen.findByRole("switch", { name: `Use ${name}` });
const isOn = (element: Element) => element.getAttribute("aria-checked") === "true";
const said = () => getToasts().map(({ message }) => message);
const real = (id: string) => useStore.getState().real.find((s) => s.id === id)!;
const tell = (id: string, patch: Partial<Server>) => act(() => applyEvent({ type: "server", server: { ...real(id), ...patch } }));

test("the nav leads to the page of a server with mods, and Vanilla has none", async () => {
  const router = open("/servers/creative/mods");
  expect((await screen.findByRole("link", { name: "Mods" })).getAttribute("href")).toBe("/servers/creative/mods");
  await screen.findByRole("heading", { level: 1, name: "Mods" });
  tell("creative", { type: "Paper" as Server["type"] });
  await screen.findByRole("heading", { level: 1, name: "Plugins" });
  expect(screen.getByRole("link", { name: "Plugins" })).toBeTruthy();
  tell("creative", { type: "Vanilla", mods: null });
  await waitFor(() => expect(router.state.location.pathname).toBe("/servers/creative"));
  expect(screen.queryByRole("link", { name: /Mods|Plugins/ })).toBeNull();
});

test.each(["mira", "jonas"])("%s has neither the entry nor the page", async (name) => {
  const router = open("/servers/survival/mods", name);
  await screen.findByRole("heading", { level: 1, name: "Survival" });
  expect(router.state.location.pathname).toBe("/servers/survival");
  expect(screen.queryByRole("link", { name: "Mods" })).toBeNull();
});

test("a switch turns at once, and back when it was not saved", async () => {
  open("/servers/creative/mods");
  const one = await toggle();
  let fail = () => {};
  vi.spyOn(api, "switchMod").mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  fireEvent.click(one);
  expect(isOn(one)).toBe(false);
  await act(async () => fail());
  expect(isOn(one)).toBe(true);
  expect(said()).toEqual([`${MOD} was not switched off`]);
  await act(async () => getToasts()[0].action!());
  expect(isOn(one)).toBe(false);
  expect(real("creative").mods!.find(({ name }) => name === MOD)!.on).toBe(false);
});

test("deleting asks first, with the password when it is old", async () => {
  open("/servers/creative/mods", "admin", 0);
  const button = await screen.findByRole("button", { name: `Delete ${MOD}` });
  button.focus();
  fireEvent.click(button);
  const question = within(await screen.findByRole("alertdialog", { name: `Delete ${MOD}?` }));
  fireEvent.change(question.getByLabelText("Your password"), { target: { value: "right" } });
  fireEvent.click(question.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.queryByText(MOD)).toBeNull());
  expect(said()).toEqual([`${MOD} is deleted`]);
  await waitFor(() => expect(document.activeElement?.tagName).toBe("H2"));
});

test("while the server runs nothing can be changed, and the page says why", async () => {
  open("/servers/creative/mods");
  const one = await toggle();
  one.focus();
  tell("creative", { state: "online" });
  const why = screen.getByText(/Creative is running\. Mods can only be changed while it is stopped/).closest('[role="status"]')!;
  expect(one).toHaveProperty("disabled", true);
  expect(one.getAttribute("aria-describedby")).toBe(why.id);
  expect(screen.getByRole("button", { name: `Delete ${MOD}` }).getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement?.textContent).toBe("Mods");
  fireEvent.click(screen.getByRole("button", { name: `Delete ${MOD}` }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  tell("creative", { state: "offline", backingUp: true });
  screen.getByText(/Creative is being backed up/);
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  tell("creative", { backingUp: false });
  expect(one).toHaveProperty("disabled", false);
});

test.each([
  ["en", "A backup of Creative is being restored. Mods can be changed once that is done."],
  ["de", "Von Creative wird gerade ein Backup wiederhergestellt. Mods kannst du danach wieder ändern."],
])("while a backup is restored nothing can be changed either (%s)", async (language, text) => {
  await i18n.changeLanguage(language);
  open("/servers/creative/mods");
  await screen.findByText(MOD);
  const one = document.querySelectorAll('.modRow [role="switch"]')[0];
  const [{ id, at }] = real("creative").backups;
  tell("creative", { restoring: { id, at } });
  const why = screen.getByText(text).closest('[role="status"]')!;
  expect(one).toHaveProperty("disabled", true);
  expect(one.getAttribute("aria-describedby")).toBe(why.id);
  expect(why.querySelector("button")).toBeNull();
  tell("creative", { restoring: null, restored: { of: at, worked: true } });
  expect(one).toHaveProperty("disabled", false);
});

test("a server that starts while the question is open keeps the file and says why", async () => {
  open("/servers/creative/mods");
  fireEvent.click(await screen.findByRole("button", { name: `Delete ${MOD}` }));
  const yes = await screen.findByRole("button", { name: "Delete" });
  act(() => dev!.triggers.online.run(real("creative")));
  await act(async () => fireEvent.click(yes));
  await waitFor(() => expect(said()).toEqual(["Creative is starting. Mods can only be changed while it is stopped."]));
  expect(screen.getByText(MOD)).toBeTruthy();
});

test("the search finds a file, and Specula's own has no switch", async () => {
  open("/servers/creative/mods");
  await toggle();
  screen.getByText("bluemap-5.9-fabric.jar");
  expect(screen.queryByRole("switch", { name: /bluemap/ })).toBeNull();
  fireEvent.change(screen.getByLabelText("Search in Mods"), { target: { value: "RAIN" } });
  expect(screen.getAllByRole("switch", { name: /^Use/ })).toHaveLength(1);
  fireEvent.change(screen.getByLabelText("Search in Mods"), { target: { value: "nothing" } });
  screen.getByText('No file matches "nothing"');
});
