import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (as: string, page = "/servers/survival") => {
  localStorage.setItem("specula-sample-session", as);
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [page] })} useTransitions={false} />);
};
const survival = () => dev!.servers().find((s) => s.id === "survival")!;
const toggle = () => screen.findByRole("switch", { name: "Maintenance" });
const ask = async () => {
  fireEvent.click(await toggle());
  const dialog = within(await screen.findByRole("dialog"));
  return { dialog, names: await dialog.findByRole("combobox", { name: /Players who can join/ }) };
};

test("it asks who can join and what happens to the rest, a half typed name holds it up", async () => {
  open("admin");
  const { dialog, names } = await ask();
  dialog.getByText("Operators can always join: Mossfox");
  dialog.getByText("Online and not picked: Kupferkessel, lena_baut, TinkerTom, and Nachtfalter");
  expect(survival().maintenance).toBeNull();

  fireEvent.change(names, { target: { value: "Kupferkessel, a b," } });
  dialog.getByText("Online and not picked: lena_baut, TinkerTom, and Nachtfalter");
  fireEvent.click(dialog.getByRole("radio", { name: /Kick them now/ }));
  fireEvent.click(dialog.getByRole("button", { name: "Turn on" }));
  expect(document.activeElement).toBe(names);
  expect(survival().maintenance).toBeNull();

  fireEvent.change(names, { target: { value: "" } });
  fireEvent.click(dialog.getByRole("button", { name: "Turn on" }));
  await waitFor(() => expect(survival().online.map((p) => p.name)).toEqual(["Mossfox", "Kupferkessel"]));
  await screen.findByText("Only operators and picked players can join.");
  expect((await toggle()).getAttribute("aria-checked")).toBe("true");
});

test("a press on the button takes the name that is still being typed, and does not make it move away first", async () => {
  open("admin");
  const { dialog, names } = await ask();
  act(() => names.focus());
  fireEvent.change(names, { target: { value: "oxid4te" } });
  const button = dialog.getByRole("button", { name: "Turn on" });
  // Prevented, so the field keeps the focus until the click.
  expect(fireEvent.mouseDown(button)).toBe(false);
  fireEvent.click(button);
  await waitFor(() => expect(survival().maintenance).not.toBeNull());
  expect((await api.maintenance("survival")).players).toEqual(["oxid4te"]);
});

test("after a look at who can join the focus is back on its button", async () => {
  dev!.triggers.maintenance.run(survival());
  open("admin");
  const button = await screen.findByRole("button", { name: "Change who can join" });
  act(() => button.focus());
  fireEvent.click(button);
  fireEvent.click(await within(await screen.findByRole("dialog")).findByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(document.activeElement).toBe(button));
});

test("a kick does not promise that they can come back at once", async () => {
  dev!.triggers.maintenance.run(survival());
  open("mira", "/servers/survival/players");
  fireEvent.click(await screen.findByRole("button", { name: "Kick TinkerTom" }));
  await screen.findByText("During maintenance only operators and picked players can join again.");
});

test("the status page of a stopped server does not say that anyone can join", async () => {
  dev!.triggers.maintenance.run(survival());
  const ask = vi.spyOn(api, "status");
  open("", "/status/survival");
  await screen.findByText("Only a few picked players can join right now.");
  const status = (await ask.mock.results[0].value)!;
  cleanup();
  ask.mockResolvedValue({ ...status, online: false });
  open("", "/status/survival");
  await screen.findByText("The server is off right now.");
  expect(screen.queryByText(/can join right now/)).toBeNull();
});

test("off is one click, undo brings it back with the same players", async () => {
  open("admin");
  await api.startMaintenance("survival", { players: ["oxid4te"], message: "Back at 8" }, false);
  await screen.findByRole("button", { name: "Change who can join" });
  fireEvent.click(await toggle());
  await waitFor(() => expect(survival().maintenance).toBeNull());
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => expect(survival().maintenance).not.toBeNull());
  expect(await api.maintenance("survival")).toMatchObject({ players: ["oxid4te"], message: "Back at 8" });
});

test("the question closes when someone else turned it on meanwhile", async () => {
  open("admin");
  await ask();
  act(() => dev!.triggers.maintenance.run(survival()));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  // It does not come back by itself.
  act(() => dev!.triggers.maintenance.run(survival()));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("on the settings page it does not save what else was typed there", async () => {
  open("admin", "/servers/survival/settings");
  const save = vi.spyOn(api, "saveSettings");
  fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), { target: { value: "Half typed" } });
  const { dialog } = await ask();
  fireEvent.click(dialog.getByRole("button", { name: "Turn on" }));
  await waitFor(() => expect(survival().maintenance).not.toBeNull());
  expect(save).not.toHaveBeenCalled();
});

test("a helper reads it but has no switch, and accepting someone does not promise that they can join now", async () => {
  dev!.triggers.maintenance.run(survival());
  open("jonas");
  await screen.findByText("Only operators and picked players can join.");
  expect(screen.queryByRole("switch", { name: "Maintenance" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Change who can join" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Accept.*Haselmaus|Haselmaus.*accept/i }));
  await screen.findByText("Haselmaus can join after maintenance");
});

test("the server list says it", async () => {
  dev!.triggers.maintenance.run(survival());
  open("jonas", "/servers");
  expect((await screen.findByText(", maintenance")).parentElement?.textContent).toBe("5 of 20 players, maintenance");
});
