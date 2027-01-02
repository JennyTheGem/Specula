import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { signOut, useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("scrollTo", () => {});
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
  localStorage.setItem("specula-sample-session", "nora");
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(path: string) {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return Object.assign(() => router.state.location.pathname, { go: (to: string) => act(() => router.navigate(to)) });
}
/** The pages of the open server in the nav. */
const links = async (id: string) => {
  const found = () => [...document.querySelectorAll(`.beySidebar a[href^="/servers/${id}/"]`)].map((link) => link.getAttribute("href")!.split("/")[3]);
  await vi.waitFor(() => expect(found()).toContain("players"), 5000);
  return found();
};

test.each(["console", "mods", "discord", "settings", "settings/backups"])("an admin of a server opens its %s", async (page) => {
  const at = open(`/servers/survival/${page}`);
  expect(await links("survival")).toEqual(["console", "players", "map", "mods", "discord", "settings"]);
  expect(at()).toBe(`/servers/survival/${page}`);
});

test.each(["settings/backups", "console", "mods", "discord"])("where they are a helper %s leads to the dashboard", async (page) => {
  const at = open(`/servers/creative/${page}`);
  await vi.waitFor(() => expect(at()).toBe("/servers/creative"));
  expect(await links("creative")).toEqual(["players", "map"]);
});

test.each(["/accounts", "/activity"])("%s is not for them", async (page) => {
  const at = open(page);
  await vi.waitFor(() => expect(at()).toBe("/servers"));
});

const main = () => within(screen.getByRole("main"));

test("a server they have no role on is not there", async () => {
  open("/servers/modded");
  await screen.findByRole("heading", { name: "This server does not exist" });
  expect(screen.queryByText("Modded")).toBeNull();
});

test("the list has the power switch only where they are an admin, and nothing to add or remove a server", async () => {
  open("/servers");
  await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));
  expect(main().getAllByRole("switch")).toHaveLength(1);
  expect(within(main().getByRole("switch").closest("li")!).getByRole("link", { name: /Survival/ })).toBeTruthy();
  expect(main().queryAllByRole("button", { name: /remove|Add server/i })).toEqual([]);
});

test("memory and CPU are one line to read, the rest of the section saves, and there is no way to remove the server", async () => {
  const save = vi.spyOn(api, "saveSettings");
  open("/servers/survival/settings");
  const name = await screen.findByLabelText("Name");
  main().getByText("This server has 6 GB of memory and 4 CPU cores. Only an owner or an admin for all servers can change that.");
  expect(main().queryByRole("slider")).toBeNull();
  expect(main().queryByRole("combobox", { name: "CPU" })).toBeNull();
  expect(main().queryByText("Remove server")).toBeNull();
  fireEvent.change(name, { target: { value: "Survival 2" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull(), 3000);
  expect(save.mock.calls).toEqual([["survival", { general: { name: "Survival 2" } }]]);
  expect(useStore.getState().servers.find(({ id }) => id === "survival")?.name).toBe("Survival 2");
});

const field = () => screen.getByLabelText<HTMLInputElement>("Name");
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const TAKEN = "Another server has this name";

test("the name of a server they do not see is refused at the field, on its tab, until they type again", async () => {
  const at = open("/servers/survival/settings");
  await screen.findByLabelText("Name");
  fireEvent.change(field(), { target: { value: "Modded" } });
  expect(screen.queryByText(TAKEN)).toBeNull();
  await at.go("/servers/survival/settings/backups");
  press("Save");
  await screen.findByText(TAKEN, {}, { timeout: 3000 });
  expect(at()).toBe("/servers/survival/settings");
  await vi.waitFor(() => expect(document.activeElement === field()).toBe(true), 5000);
  expect([field().getAttribute("aria-invalid"), screen.queryByText("The changes were not saved. Try again.")]).toEqual(["true", null]);
  fireEvent.change(field(), { target: { value: "Modded 2" } });
  expect(field().getAttribute("aria-invalid")).not.toBe("true");
  press("Save");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull(), 3000);
  expect(useStore.getState().servers.find(({ id }) => id === "survival")?.name).toBe("Modded 2");
});

test("whoever typed another name while the taken one was saved reads it in a message", async () => {
  open("/servers/survival/settings");
  await screen.findByLabelText("Name");
  let fail = () => {};
  vi.spyOn(api, "saveSettings").mockReturnValue(new Promise((_, reject) => (fail = () => reject(new ApiError("taken")))));
  fireEvent.change(field(), { target: { value: "Modded" } });
  press("Save");
  fireEvent.change(field(), { target: { value: "Modded 2" } });
  await act(async () => fail());
  await screen.findByText("Not saved: another server is called Modded");
  expect(field().getAttribute("aria-invalid")).not.toBe("true");
});

test("whoever wants to leave while the taken name is saved reads it beside the question, and stays at the field", async () => {
  const at = open("/servers/survival/settings");
  await screen.findByLabelText("Name");
  let fail = () => {};
  vi.spyOn(api, "saveSettings").mockReturnValue(new Promise((_, reject) => (fail = () => reject(new ApiError("taken")))));
  fireEvent.change(field(), { target: { value: "Modded" } });
  press("Save");
  await at.go("/servers");
  const message = () => screen.queryByText("Not saved: another server is called Modded");
  expect([at(), screen.queryByRole("alertdialog"), message()]).toEqual(["/servers/survival/settings", null, null]);
  await act(async () => fail());
  const question = await screen.findByRole("alertdialog", { name: "Leave without saving?" });
  await vi.waitFor(() => expect(message()).toBeTruthy());
  fireEvent.click(within(question).getByRole("button", { name: "Stay" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect([at(), field().getAttribute("aria-invalid")]).toEqual(["/servers/survival/settings", "true"]);
});

test("without a bot or a Discord server the pages tab sends them nowhere they cannot go", async () => {
  open("/servers/survival/settings/pages");
  const note = () => screen.getByRole("button", { name: /^Whitelist page/ }).querySelector(".meta")!.textContent;
  await vi.waitFor(() => expect(note()).toBe("What a player sees after /whitelist in Discord or with an invite link"), 3000);
  fireEvent.click(screen.getByRole("button", { name: /^Whitelist page/ }));
  fireEvent.click(screen.getByRole("switch", { name: "Invite links" }));
  press("Save");
  await vi.waitFor(() => expect(note()).toBe("What a player sees after /whitelist in Discord"), 3000);
  fireEvent.click(screen.getByRole("button", { name: /^Status page/ }));
  const ask = "Until the bot works for this server, only the button to your Discord shows. An owner or an admin for all servers can see to that.";
  for (const change of [() => act(async () => dev!.bot("none")), () => act(async () => dev!.bot("alone")), () => act(async () => dev!.bot("refused"))]) {
    await change();
    await vi.waitFor(() => expect(note()).toBe("Not used right now. Turn on invite links here"));
    screen.getByText(ask);
  }
  await act(async () => dev!.bot("online"));
  await act(() => api.saveSettings("survival", { discord: { whitelist: false } }));
  // This switch is theirs.
  await vi.waitFor(() => expect(note()).toBe("Not used right now. Turn on invite links here, or /whitelist on this server's Discord page"));
  expect(screen.queryByText(ask)).toBeNull();
});

test("without a public address the pages tab does not say that an owner can bring /whitelist", async () => {
  dev!.botAddress();
  open("/servers/survival/settings/pages");
  fireEvent.click(await screen.findByRole("button", { name: /^Status page/ }, { timeout: 3000 }));
  await screen.findByText("Specula has no public address, so there is no /whitelist and only the button to your Discord shows.");
  expect(screen.queryByText(/^Until the bot works/)).toBeNull();
});

test("the own account has no tabs and no Minecraft name", async () => {
  open("/account");
  await screen.findByText("Admin on Survival, helper on Creative");
  expect(main().queryByRole("link", { name: "Accounts" })).toBeNull();
  expect(main().queryByText("Minecraft name")).toBeNull();
});

const signIn = async (name: string) => {
  fireEvent.change(await screen.findByLabelText("User name"), { target: { value: name } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long enough" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
};

test("whoever becomes a moderator while the settings are open is signed out, and finds no way back to them", async () => {
  const at = open("/servers/survival/settings");
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Mine" } });
  localStorage.setItem("specula-sample-session", JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() }));
  await act(() => api.changeAccount("a6", { servers: { survival: "moderator" } }));
  await screen.findByText("Your session was ended. Sign in again to continue.", { selector: "p" });
  expect([at(), useStore.getState().servers]).toEqual(["/login", []]);
  await signIn("nora");
  await screen.findByRole("heading", { name: "Servers" });
  await at.go("/servers/survival/settings");
  expect(await links("survival")).toEqual(["players", "map"]);
  expect([at(), screen.queryByLabelText("Name")]).toEqual(["/servers/survival", null]);
});

test("after an admin in the same browser they get nothing of what that one saw", async () => {
  localStorage.setItem("specula-sample-session", "admin");
  open("/servers/survival");
  await vi.waitFor(() => expect(useStore.getState()).toMatchObject({ loaded: true, logs: { modded: expect.anything() } }), 5000);
  await act(() => signOut());
  await signIn("nora");
  await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));
  const { servers, real, logs } = useStore.getState();
  expect([servers.map(({ id }) => id), real.map(({ id }) => id), Object.keys(logs)]).toEqual([["survival", "creative"], ["survival", "creative"], ["survival"]]);
  expect(real[1]).toMatchObject({ backups: [], commands: [], operators: [], whitelist: [], reports: null, mods: null });
  expect(screen.queryByText("Modded")).toBeNull();
});
