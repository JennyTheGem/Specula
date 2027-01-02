import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { attempt } from "./actions";
import App from "./App";
import { api, dev, NotBuiltError, type ServerSettings } from "./api";
import { toast } from "./components/beyond/primitives/toast";
import { getToasts } from "./components/beyond/primitives/toast/toastQueue";
import i18n from "./i18n";
import { useStore } from "./store";

const KEY = "specula-sample-session";
const YET = "This version of Specula cannot do that yet.";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem(KEY, "owner");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], real: [], loaded: false, lost: false, ended: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (path: string) => render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />);

test("what this version cannot do yet is said once, without a button to try again, and is not asked for again", async () => {
  await attempt(() => Promise.reject(new NotBuiltError()), { failed: "It failed", again: () => {} });
  expect(getToasts()).toMatchObject([{ message: YET }]);
  expect(getToasts()[0]).not.toHaveProperty("actionLabel", expect.anything());
  toast.clear();
  const player = vi.spyOn(api, "player").mockRejectedValue(new NotBuiltError());
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  open("/servers/survival/players/Mossfox");
  await screen.findByText(YET);
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  vi.useRealTimers();
  expect(player).toHaveBeenCalledOnce();
  cleanup();
  vi.spyOn(api, "settings").mockRejectedValue(new NotBuiltError());
  vi.spyOn(api, "discord").mockRejectedValue(new NotBuiltError());
  for (const path of ["settings", "discord"]) {
    open(`/servers/survival/${path}`);
    await screen.findByText(YET);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    cleanup();
  }
});

/** A backend that has only these. */
const some = ({ join, discord }: ServerSettings) => ({ join, discord }) as ServerSettings;

test("without a bot the way to its page stays when the rest of the general tab is not there", async () => {
  const { settings } = api;
  vi.spyOn(api, "settings").mockImplementation(async (id) => some(await settings(id)));
  const discord = vi.spyOn(api, "discord");
  const links = () => document.querySelectorAll('a[href="/servers/creative/discord"]').length;
  open("/servers/creative/settings");
  await screen.findByText(YET, { ignore: "[hidden] *" });
  // The one in the nav.
  await vi.waitFor(() => expect(links()).toBe(1));
  expect(screen.queryByRole("link", { name: "Set up Discord" })).toBeNull();
  cleanup();
  discord.mockResolvedValue(null);
  open("/servers/creative/settings");
  fireEvent.click(await screen.findByRole("link", { name: "Set up Discord" }));
  await screen.findByRole("heading", { level: 1, name: "Discord" });
});

/** And one more. */
const withOne = (section: "general" | "maintenance" | "game" | "rules") => {
  const { settings } = api;
  vi.spyOn(api, "settings").mockImplementation(async (id) => {
    const all = await settings(id);
    return { ...some(all), [section]: all[section] };
  });
};
/** The notice says what is missing, in its place: below what is there, or above it. */
const missing = (name: string, there: HTMLElement, place: number = Node.DOCUMENT_POSITION_FOLLOWING) => {
  const title = within(screen.getByRole("region", { name })).getByRole("heading", { level: 2, name });
  expect(title.parentElement!.textContent).toBe(name + YET);
  expect(screen.getAllByText(YET, { ignore: "[hidden] *" })).toHaveLength(1);
  expect(there.compareDocumentPosition(title) & place).toBeTruthy();
};

test("with the general settings there, what is missing of their tab says so below them, by its name", async () => {
  withOne("general");
  open("/servers/creative/settings");
  missing("Maintenance", await screen.findByLabelText("Restart after a crash"));
});

test("with only memory and CPU of the general settings there, both can be saved and the rest says that it is missing", async () => {
  const { settings, saveSettings } = api;
  const only = (all: ServerSettings) => ({ ...some(all), general: { memory: all.general.memory, cpu: all.general.cpu } }) as ServerSettings;
  vi.spyOn(api, "settings").mockImplementation(async (id) => only(await settings(id)));
  const save = vi.spyOn(api, "saveSettings").mockImplementation(async (id, changes) => only(await saveSettings(id, changes)));
  vi.spyOn(api, "discord").mockResolvedValue(null);
  open("/servers/creative/settings");
  fireEvent.keyDown(await screen.findByRole("slider", { name: "Memory limit" }), { key: "ArrowRight" });
  for (const name of ["Name, address and version", "Maintenance"]) expect(screen.getByRole("region", { name }).textContent).toBe(name + YET);
  expect(screen.queryByRole("region", { name: "General" })).toBeNull();
  expect([screen.queryByLabelText("Name"), screen.getByText("CPU limit").textContent]).toEqual([null, "CPU limit"]);
  expect(screen.getAllByRole("link", { name: "Set up Discord" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(save.mock.calls).toEqual([["creative", { general: { memory: 4 } }]]));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
});

test("with Minecraft's settings there and the general ones not, they show for the server's own version", async () => {
  withOne("game");
  open("/servers/modded/settings/minecraft");
  const top = await screen.findByRole("heading", { name: "Join and play" });
  // It runs on 1.20.1, which cannot leave the addresses out.
  expect(screen.getByText(/^This Minecraft version always writes/)).toBeTruthy();
  missing("World rules", top);
});

test.each([
  ["maintenance", "", "General", "Operators of this Minecraft server"],
  ["rules", "/minecraft", "Minecraft", "Keep items after dying"],
] as const)("with only the %s of a tab there, the first part says above them that it is missing, by its name", async (section, tab, name, there) => {
  withOne(section);
  open(`/servers/creative/settings${tab}`);
  missing(name, await screen.findByLabelText(there), Node.DOCUMENT_POSITION_PRECEDING);
});

test("of a server's settings those that are there work, and the others say that they are not", async () => {
  const { settings, saveSettings } = api;
  vi.spyOn(api, "settings").mockImplementation(async (id) => some(await settings(id)));
  const save = vi.spyOn(api, "saveSettings").mockImplementation(async (id, changes) => some(await saveSettings(id, changes)));
  vi.spyOn(api, "uploadBackground").mockRejectedValue(new NotBuiltError());
  for (const tab of ["", "/minecraft", "/backups", "/schedule", "/countdown"]) {
    open(`/servers/creative/settings${tab}`);
    await screen.findByText(YET, { ignore: "[hidden] *" });
    expect(screen.queryAllByRole("textbox")).toEqual([]);
    cleanup();
  }
  open("/servers/creative/settings/pages");
  const fold = (name: string) => screen.findByRole<HTMLButtonElement>("button", { name: new RegExp(`^${name}`) });
  for (const name of ["Status page", "Map page", "Report page"]) {
    const button = await fold(name);
    expect([button.disabled, within(button).queryByText(YET)?.className]).toEqual([true, "meta"]);
  }
  fireEvent.click(await fold("Whitelist page"));
  const heading = await screen.findByLabelText<HTMLInputElement>("Heading");
  fireEvent.change(heading, { target: { value: "Come in" } });
  const picker = document.querySelector<HTMLInputElement>("input[type=file]")!;
  await act(async () => void fireEvent.change(picker, { target: { files: [new File(["x"], "sky.png", { type: "image/png" })] } }));
  expect(screen.getByLabelText("Whitelist page", { exact: false, selector: "[role=region]" }).textContent).toContain(YET);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull(), { timeout: 3000 });
  expect(save.mock.calls.map(([, changes]) => changes)).toMatchObject([{ join: { texts: { en: { heading: "Come in" } } } }]);
  expect(heading.value).toBe("Come in");
});
