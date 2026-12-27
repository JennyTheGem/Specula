import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";

const signIn = (name: string, typedAt = Date.now()) => localStorage.setItem("specula-sample-session", name === "admin" ? JSON.stringify({ name, admin: true, typedAt }) : name);

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  signIn("admin");
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(path = "/discord") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return { path: () => router.state.location.pathname };
}
const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => {
  button(name).focus();
  fireEvent.click(button(name));
};
const token = () => screen.getByLabelText<HTMLInputElement>("Bot token");
const heading = () => screen.getByRole("heading", { level: 1 });

test("without a token it asks for one, checks it, and the field is gone once it is saved", async () => {
  dev!.bot("none");
  const sent = vi.spyOn(api, "setDiscordToken");
  open();
  await screen.findByRole("heading", { name: "Set up the bot" });
  press("Save token");
  await screen.findByText("Paste the token");
  expect(document.activeElement).toBe(token());
  fireEvent.change(token(), { target: { value: "nonsense" } });
  press("Save token");
  await screen.findByText(/does not look like a bot token/);
  expect(sent).not.toHaveBeenCalled();
  fireEvent.change(token(), { target: { value: " one.two.three " } });
  press("Save token");
  await screen.findByText("Starting");
  expect(sent.mock.calls).toEqual([["one.two.three"]]);
  expect(screen.queryByLabelText("Bot token")).toBeNull();
  expect(document.body.innerHTML).not.toContain("one.two.three");
  await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
  await screen.findByText("Online", {}, { timeout: 3000 });
});

test("replacing asks for the password when it was typed long ago, and gives the focus back", async () => {
  signIn("admin", 0);
  open();
  await screen.findByText(/^Set on/);
  press("Replace token");
  expect(document.activeElement).toBe(token());
  press("Cancel");
  expect(document.activeElement).toBe(button("Replace token"));
  press("Replace token");
  expect(token().value).toBe("");
  fireEvent.change(token(), { target: { value: "one.two.three" } });
  press("Save token");
  const dialog = await screen.findByRole("alertdialog", { name: "Replace the bot token?" });
  fireEvent.change(within(dialog).getByLabelText("Your password"), { target: { value: "long enough" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Replace token" }));
  await screen.findByText("Starting", {}, { timeout: 3000 });
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Replace token")));
});

test("removing always asks, and leads back to the start", async () => {
  open();
  await screen.findByText(/^Set on/);
  press("Remove token");
  const dialog = await screen.findByRole("alertdialog", { name: "Remove the bot token?" });
  expect(dialog.textContent).toContain("/whitelist stops working");
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove token" }));
  await screen.findByRole("heading", { name: "Set up the bot" }, { timeout: 3000 });
  await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
});

test("while it is being removed nothing else can be pressed", async () => {
  let done = () => {};
  vi.spyOn(api, "removeDiscordToken").mockReturnValue(new Promise((resolve) => (done = resolve)));
  open();
  await screen.findByText(/^Set on/);
  press("Remove token");
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove token" }));
  await vi.waitFor(() => expect(button("Replace token").hasAttribute("disabled")).toBe(true));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  press("Remove token");
  expect(screen.queryByRole("alertdialog", { name: "Remove the bot token?" })).toBeNull();
  await act(async () => done());
  expect(button("Replace token").hasAttribute("disabled")).toBe(false);
});

test("a first token that Discord refuses does not send anyone to an invite that is not there", async () => {
  dev!.bot("none");
  await api.setDiscordToken("wrong.one.here");
  open();
  await screen.findByText("Token refused", {}, { timeout: 3000 });
  expect(screen.queryByRole("heading", { name: "Discord servers" })).toBeNull();
  cleanup();
  // Its Discord server is still saved, but nobody knows whether the bot is in it.
  open("/servers/survival/settings/discord");
  await screen.findByText(/has not been online yet/);
  expect(screen.queryByText(/has left the Discord server/)).toBeNull();
});

test("a Discord server the bot has left can be let go and picked again, the select stays", async () => {
  dev!.bot("alone");
  open("/servers/survival/settings/discord");
  const picker = () => screen.getByRole("combobox", { name: "Discord server" });
  await screen.findByText(/The bot has left the Discord server you picked/);
  fireEvent.click(picker());
  fireEvent.click(await screen.findByRole("option", { name: "None" }));
  await screen.findByRole("button", { name: "Save" });
  fireEvent.click(picker());
  fireEvent.click(await screen.findByRole("option", { name: "No longer there" }));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
});

test("each Discord server names its Minecraft servers, an empty one leads to their settings", async () => {
  const { path } = open();
  const rows = within(await screen.findByRole("list", { name: "Discord servers" })).getAllByRole("listitem");
  expect(within(rows[0]).getByRole("link", { name: "Survival" }).getAttribute("href")).toBe("/servers/survival/settings/discord");
  expect(rows[1].textContent).toContain("No Minecraft server belongs to it yet");
  fireEvent.click(within(rows[1]).getByRole("button"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Creative" }));
  await vi.waitFor(() => expect(path()).toBe("/servers/creative/settings/discord"));
});

test("the tab shows its switches only with a Discord server, and says what is missing", async () => {
  const save = vi.spyOn(api, "saveSettings");
  open("/servers/creative/settings/discord");
  const picker = await screen.findByRole("combobox", { name: "Discord server" });
  expect(screen.queryByRole("switch", { name: "/whitelist" })).toBeNull();
  fireEvent.click(picker);
  fireEvent.click(await screen.findByRole("option", { name: "Creative Corner" }));
  fireEvent.click(await screen.findByRole("switch", { name: "/whitelist" }));
  fireEvent.click(screen.getByRole("switch", { name: "Server stopped" }));
  press("Save");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(save.mock.calls).toEqual([["creative", { discord: { guild: "000000000000000002", whitelist: false, events: { started: true, stopped: false, crashed: true, backup: true } } }]]);

  act(() => dev!.bot("alone"));
  await screen.findByText(/The bot has left the Discord server you picked/);
  expect(screen.queryByRole("switch", { name: "/whitelist" })).toBeNull();
  act(() => dev!.bot("none"));
  await screen.findByText("Specula has no Discord bot yet.");
  expect(screen.getByRole("link", { name: "Set up the bot" }).getAttribute("href")).toBe("/discord");
  expect(screen.queryByRole("combobox", { name: "Discord server" })).toBeNull();
});

test.each(["mira", "jonas"])("%s gets neither the page nor its entry", async (name) => {
  signIn(name);
  const { path } = open();
  await screen.findByRole("heading", { name: "Servers" });
  expect(path()).toBe("/servers");
  expect(screen.queryByRole("link", { name: "Discord" })).toBeNull();
});
