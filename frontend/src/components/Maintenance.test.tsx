import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import { setClock } from "../clock";
import i18n from "../i18n";
import { useStore } from "../store";
import { LocaleContext } from "./beyond/settings/locale";
import MaintenanceNote from "./MaintenanceNote";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  // Nobody comes or goes on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  setClock(Date.now());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (as: string, ...pages: string[]) => {
  localStorage.setItem("specula-sample-session", as);
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: pages.length ? pages : ["/servers/survival"] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return router;
};
const survival = () => dev!.servers().find((s) => s.id === "survival")!;
const toggle = () => screen.findByRole("switch", { name: "Maintenance" });
const ask = async () => {
  fireEvent.click(await toggle());
  const dialog = within(await screen.findByRole("dialog"));
  return { dialog, names: await dialog.findByRole("combobox", { name: /Players who can join/ }) };
};

test.each([60_000, -600_000])("with the backend %i ms ahead of this device it started a moment ago, and not in a minute", (off) => {
  setClock(Date.now() + off);
  const { container } = render(<LocaleContext value={{ locale: "en" }}><MaintenanceNote since={Date.now() + off} always={{ operators: true, admins: true }} /></LocaleContext>);
  expect(container.textContent).toMatch(/Turned on \d+ seconds? ago/);
});

test("the question starts in the field for the names, also when it had to load twice", async () => {
  open("admin");
  const { dialog, names } = await ask();
  await waitFor(() => expect(document.activeElement).toBe(names));
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  dev!.setAnswers({ fail: true });
  fireEvent.click(await toggle());
  const again = await within(await screen.findByRole("dialog")).findByRole("button", { name: "Try again" });
  dev!.setAnswers({ fail: false });
  act(() => again.focus());
  fireEvent.click(again);
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox", { name: /Players who can join/ })));
});

test("it asks who can join and what happens to the rest, a half typed name holds it up", async () => {
  open("admin");
  const { dialog, names } = await ask();
  dialog.getByText("Operators can always join: Mossfox");
  dialog.getByText("Owners and admins for all servers can always join: Kupferkessel and Nachtfalter");
  dialog.getByText("Online and not picked: lena_baut and TinkerTom");
  expect(survival().maintenance).toBeNull();

  fireEvent.change(names, { target: { value: "lena_baut, a b," } });
  dialog.getByText("Online and not picked: TinkerTom");
  fireEvent.click(dialog.getByRole("radio", { name: /Kick them now/ }));
  fireEvent.click(dialog.getByRole("button", { name: "Turn on" }));
  expect(document.activeElement).toBe(names);
  expect(survival().maintenance).toBeNull();

  fireEvent.change(names, { target: { value: "" } });
  fireEvent.click(dialog.getByRole("button", { name: "Turn on" }));
  await waitFor(() => expect(survival().online.map((p) => p.name)).toEqual(["Mossfox", "Kupferkessel", "lena_baut", "Nachtfalter"]));
  await screen.findByText("Only operators, owners, admins for all servers and picked players can join.");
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
  await screen.findByText("During maintenance only operators, owners, admins for all servers and picked players can join again.");
});

test("the status page of a stopped server does not say that anyone can join", async () => {
  dev!.triggers.maintenance.run(survival());
  const ask = vi.spyOn(api, "status");
  open("", "/status/survival");
  await screen.findByText("Only a few players can join right now.");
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
  await screen.findByText("Only operators, owners, admins for all servers and picked players can join.");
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

test("the back button to another settings tab closes the question", async () => {
  const router = open("admin", "/servers/survival/settings/schedule", "/servers/survival/settings");
  await ask();
  await act(() => router.navigate(-1));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await act(() => router.navigate(1));
  await toggle();
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the settings turn each group off and on again, the dialog and who is not picked follow", async () => {
  open("admin", "/servers/survival/settings");
  const save = async (...names: string[]) => {
    for (const name of names) fireEvent.click(await screen.findByRole("switch", { name }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Discard" })).toBeNull());
  };
  const [OPERATORS, ADMINS] = ["Operators of this Minecraft server", "Owners and admins for all servers"];
  expect((await screen.findByRole("switch", { name: OPERATORS })).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("switch", { name: ADMINS }).getAttribute("aria-checked")).toBe("true");

  await save(OPERATORS);
  const first = await ask();
  first.dialog.getByText("Operators can only join if you pick them.");
  first.dialog.getByText("Owners and admins for all servers can always join: Kupferkessel and Nachtfalter");
  first.dialog.getByText("Online and not picked: Mossfox, lena_baut, and TinkerTom");
  // It is on this page: only the dialog leaves.
  fireEvent.click(first.dialog.getByRole("link", { name: "Change this in the server settings" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const maintenance = await toggle();
  await waitFor(() => expect(document.activeElement).toBe(maintenance));

  await save(ADMINS);
  const second = await ask();
  second.dialog.getByText("Owners and admins for all servers can only join if you pick them.");
  second.dialog.getByText("If you pick nobody, nobody can join.");
  second.dialog.getByText("Online and not picked: Mossfox, Kupferkessel, lena_baut, TinkerTom, and Nachtfalter");
  fireEvent.click(second.dialog.getByRole("button", { name: "Cancel" }));

  await save(OPERATORS, ADMINS);
  const third = await ask();
  third.dialog.getByText("Operators can always join: Mossfox");
  expect(third.dialog.queryByRole("link")).toBeNull();
});

test("a change of the settings during maintenance is in the note at once, and in an open dialog", async () => {
  dev!.triggers.maintenance.run(survival());
  open("admin");
  await screen.findByText("Only operators, owners, admins for all servers and picked players can join.");
  fireEvent.click(await screen.findByRole("button", { name: "Change who can join" }));
  const dialog = within(await screen.findByRole("dialog"));
  await dialog.findByText("Operators can always join: Mossfox");
  await act(() => api.saveSettings("survival", { maintenance: { operators: false } }));
  await dialog.findByText("Operators can only join if you pick them.");
  screen.getByText("Only owners, admins for all servers and picked players can join.");
  await act(() => api.saveSettings("survival", { maintenance: { admins: false } }));
  await screen.findByText("Only picked players can join.");
});

test("an admin without a Minecraft name is not in the dialog and finds the way to enter it", async () => {
  open("nils");
  const { dialog } = await ask();
  dialog.getByText("Owners and admins for all servers can always join: Kupferkessel and Nachtfalter");
  dialog.getByText("Your own Minecraft name is missing.");
  fireEvent.click(dialog.getByRole("link", { name: "Enter it in your account" }));
  await screen.findByText("Not set");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("an admin of one server has no Minecraft name to enter, so nothing asks for it", async () => {
  open("nora");
  const { dialog } = await ask();
  dialog.getByText("Owners and admins for all servers can always join: Kupferkessel and Nachtfalter");
  expect(dialog.queryByText("Your own Minecraft name is missing.")).toBeNull();
  expect(dialog.queryAllByRole("link")).toEqual([]);
});

test("a link in the dialog that opens a new tab leaves it open, with what was typed", async () => {
  localStorage.setItem("specula-sample-session", "nils");
  await api.saveSettings("survival", { maintenance: { operators: false } });
  open("nils", "/servers/survival/settings");
  const { dialog, names } = await ask();
  fireEvent.change(names, { target: { value: "lena_baut," } });
  const links = dialog.getAllByRole("link");
  expect(links.map((link) => link.textContent)).toEqual(["Change this in the server settings", "Enter it in your account"]);
  // On a phone the room around one would cover the other.
  expect(links[0].parentElement?.nextElementSibling).not.toBe(links[1].parentElement);
  // True: nothing stopped the browser's own way.
  for (const link of links) for (const held of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) expect(fireEvent.click(link, held)).toBe(true);
  // A dialog that closes is gone from the tree a moment later.
  await new Promise((done) => setTimeout(done, 400));
  dialog.getByText("Online and not picked: Mossfox and TinkerTom");
});

test("an operator who can only join when picked is among the suggestions", async () => {
  localStorage.setItem("specula-sample-session", "admin");
  await api.saveSettings("survival", { maintenance: { operators: false } });
  open("admin");
  const { names } = await ask();
  act(() => names.focus());
  fireEvent.change(names, { target: { value: "Moss" } });
  await screen.findByRole("option", { name: /Mossfox/ });
});

test("someone forgotten while the dialog is open does not come back with its save", async () => {
  localStorage.setItem("specula-sample-session", "admin");
  await api.startMaintenance("survival", { players: ["oxid4te", "PixelPaula"], message: "" }, false);
  await api.endMaintenance("survival");
  open("admin");
  const { dialog, names } = await ask();
  fireEvent.change(names, { target: { value: "lena_baut," } });
  dialog.getByRole("button", { name: /oxid4te/ });
  act(() => dev!.triggers.forgotten.run({ ...survival(), whitelist: ["oxid4te"] }));
  await waitFor(() => expect(dialog.queryByRole("button", { name: /oxid4te/ })).toBeNull());
  fireEvent.click(dialog.getByRole("button", { name: "Turn on" }));
  await waitFor(() => expect(survival().maintenance).not.toBeNull());
  expect((await api.maintenance("survival")).players).toEqual(["PixelPaula", "lena_baut"]);
});
