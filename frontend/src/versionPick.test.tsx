import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { SERVER_TYPES, versionRow } from "../../shared/minecraftVersions.ts";
import { api, type ServerSettings } from "./api";
import App from "./App";
import i18n from "./i18n";
import { applyEvent, useStore } from "./store";
import { versionFor } from "./versionPick";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() }));
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const go = (path: string) => render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />);
const box = (name: string) => screen.getByRole("combobox", { name });
/** Opens its list. One that closes can still be there. */
const options = (name: string) => {
  fireEvent.click(box(name));
  return within(document.getElementById(box(name).getAttribute("aria-controls")!)!);
};
/** Waits for the save too: the server is stopped, so it counts at once. */
const change = (general: Partial<ServerSettings["general"]>) => act(async () => void (await api.saveSettings("modded", { general })));
const pick = (name: string, value: string) => {
  const option = options(name).getByRole("option", { name: value });
  return act(async () => void fireEvent.click(option));
};
const shown = () => [box("Type"), box("Minecraft version")].map((one) => one.textContent);
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

test("another type gets the same version, the next older one or its oldest, and never one from before the world", () => {
  const list = ["26.3", "1.21.11", "1.21.8", "1.20.1"];
  expect(["1.21.8", "26.4.1", "1.21.10", "1.12.2"].map((wanted) => versionFor(list, wanted))).toEqual(["1.21.8", "26.3", "1.21.8", "1.20.1"]);
  expect([versionFor(list, "1.21.10", "1.21.10"), versionFor(list, "26.4.1", "26.4.1"), versionFor([], "1.20.1")]).toEqual(["1.21.11", undefined, undefined]);
});

test("a new server only ever has a version of its type, also after quick changes, and the page says when it picked another", async () => {
  const add = vi.spyOn(api, "addServer");
  go("/servers");
  await press((await screen.findByRole("button", { name: "Add server" })).textContent!);
  await screen.findByRole("combobox", { name: "Type" }, { timeout: 3000 });
  expect(shown()).toEqual(["Fabric", "26.4.1"]);
  const says = (text: string) => screen.getByText(text, { selector: "[role=status]" });
  says("Players need the same version");
  expect(options("Type").getAllByRole("option").map((one) => one.textContent)).toEqual(SERVER_TYPES);
  fireEvent.click(box("Type"));

  await pick("Type", "Paper");
  expect(shown()).toEqual(["Paper", "26.3"]);
  says("Paper has no 26.4.1, now 26.3");
  for (const type of [...SERVER_TYPES].reverse()) {
    await pick("Type", type);
    const [now, version] = shown();
    expect([now, versionRow(now, version)?.offered]).toEqual([type, true]);
  }
  // What was wanted is not forgotten on the way.
  expect(shown()).toEqual(["Fabric", "26.4.1"]);
  says("Players need the same version");

  // Picked by hand it is wanted, also when it is the one the page had picked before.
  await pick("Type", "Paper");
  await pick("Minecraft version", "26.2");
  await pick("Minecraft version", "26.3");
  says("Players need the same version");
  await pick("Type", "Fabric");
  expect(shown()).toEqual(["Fabric", "26.3"]);

  await pick("Type", "Forge");
  expect(options("Minecraft version").getAllByRole("option").filter((one) => one.textContent?.includes("Gets no security fixes any more")).map((one) => parseFloat(one.textContent!.slice(2)))).toEqual([19.2, 18.2, 16.5, 12.2]);
  fireEvent.click(box("Minecraft version"));
  await pick("Minecraft version", "1.12.2");
  says("Gets no security fixes any more");
  await pick("Type", "Quilt");
  expect(shown()).toEqual(["Quilt", "1.20.1"]);
  says("Quilt has no 1.12.2, now 1.20.1");
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Old times" } });
  await act(async () => void fireEvent.submit(screen.getByLabelText("Name").closest("form")!));
  expect(add.mock.calls).toMatchObject([[{ name: "Old times", type: "Quilt", version: "1.20.1" }]]);
  await vi.waitFor(() => expect(useStore.getState().servers.some(({ name }) => name === "Old times")).toBe(true), 3000);
});

test("the settings offer nothing older than the world and ask before a newer one", async () => {
  await change({ type: "Forge" });
  const save = vi.spyOn(api, "saveSettings");
  go("/servers/modded/settings");
  await screen.findByRole("combobox", { name: "Type" }, { timeout: 3000 });
  expect(shown()).toEqual(["Forge", "1.20.1"]);
  const older = options("Minecraft version").getAllByRole("option").filter((one) => one.getAttribute("aria-disabled") === "true");
  expect(older.map((one) => one.textContent)).toEqual(["1.19.2", "1.18.2", "1.16.5", "1.12.2"].map((version) => `${version}Older than the world`));
  fireEvent.click(older[0]);
  expect(shown()).toEqual(["Forge", "1.20.1"]);
  fireEvent.click(box("Minecraft version"));

  await pick("Type", "Fabric");
  await pick("Minecraft version", "26.3");
  screen.getByText(/cannot go back to an older one/);
  await press("Save");
  const question = await screen.findByRole("alertdialog", { name: "Change to Fabric 26.3?" });
  await act(async () => void fireEvent.click(within(question).getByRole("button", { name: "Cancel" })));
  expect(save).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await pick("Type", "NeoForge");
  // Both are new now.
  screen.getByText(/cannot go back to an older one\. Mods and plugins are made for one type.*Back the world up before you save\.$/);
  await press("Save");
  await act(async () => void fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Change to NeoForge 26.3?" })).getByRole("button", { name: "Save" })));
  expect(save.mock.calls).toEqual([["modded", { general: { type: "NeoForge", version: "26.3" } }]]);
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull(), 3000);
  // The other fields ask nothing.
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Modded 2" } });
  await press("Save");
  expect(save).toHaveBeenCalledTimes(2);
});

test("a world that ran on nobody knows what asks before any other version", async () => {
  await change({ type: "Fabric" });
  go("/servers/modded/settings");
  await screen.findByRole("combobox", { name: "Type" }, { timeout: 3000 });
  const server = useStore.getState().servers.find(({ id }) => id === "modded")!;
  act(() => applyEvent({ type: "server", server: { ...server, world: "unknown" } }));
  await pick("Minecraft version", "1.21.1");
  screen.getByText("Nobody knows which version this world ran on last. An older one can break it. Back the world up before you save.");
  const save = vi.spyOn(api, "saveSettings");
  await press("Save");
  const question = await screen.findByRole("alertdialog", { name: "Change to Fabric 1.21.1?" });
  within(question).getByText("Nobody knows which version this world ran on last. An older one can break it.");
  await act(async () => void fireEvent.click(within(question).getByRole("button", { name: "Cancel" })));
  expect(save).not.toHaveBeenCalled();
  await press("Discard");
});

test("a type without a version for this world cannot be picked, and one that is too old by now is not sent", async () => {
  await change({ type: "Fabric", version: "26.4.1" });
  go("/servers/modded/settings");
  await screen.findByRole("combobox", { name: "Type" }, { timeout: 3000 });
  await pick("Type", "Paper");
  expect(shown()).toEqual(["Paper", "26.3"]);
  screen.getByText("Paper has no 26.4.1, now 26.3");
  const save = vi.spyOn(api, "saveSettings");
  // Someone else starts it meanwhile.
  await act(() => api.start("modded"));
  await vi.waitFor(() => expect(useStore.getState().servers.find(({ id }) => id === "modded")?.world).toEqual({ type: "Fabric", version: "26.4.1" }), 3000);
  await press("Save");
  screen.getByText("This version cannot be used here, pick another one", { selector: ".beyField__error span" });
  expect(save).not.toHaveBeenCalled();
  await press("Discard");
  await vi.waitFor(() => expect(shown()).toEqual(["Fabric", "26.4.1"]));
  const paper = options("Type").getByRole("option", { name: "Paper" });
  expect([paper.getAttribute("aria-disabled"), paper.textContent]).toEqual(["true", "PaperNot for 26.4.1"]);
});
