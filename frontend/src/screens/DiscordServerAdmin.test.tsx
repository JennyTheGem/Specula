import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";

const signIn = (name: string) => localStorage.setItem("specula-sample-session", name === "admin" ? JSON.stringify({ name, admin: true, typedAt: Date.now() }) : name);

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
  await i18n.changeLanguage("en");
  localStorage.clear();
  dev!.reset();
  signIn("nora");
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  dev!.setAnswers({ fail: false, slow: false });
  localStorage.clear();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(page = "/discord") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [`/servers/survival${page}`] });
  render(<RouterProvider router={router} useTransitions={false} />);
}
/** Someone with rights on every server does this before the page is open. */
async function asAdmin(todo: () => Promise<unknown>, name = "admin") {
  signIn(name);
  await todo();
  signIn("nora");
}
const page = () => within(document.querySelector<HTMLElement>(".settingsPage")!);
const state = () => document.querySelector("dl.settings__fact dd")?.textContent;
const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => {
  button(name).focus();
  fireEvent.click(button(name));
};
const saveGone = () => vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull(), { timeout: 3000 });
const others = "An owner or an admin for all servers";

test("they see how the bot is and their server's part, and nothing to change the bot or pick another Discord server", async () => {
  open();
  await screen.findByText("Mossfox & Friends");
  expect(page().getAllByRole("heading", { level: 2 }).map((title) => title.textContent)).toEqual(["Only for Survival"]);
  expect(state()).toBe("Online");
  page().getByText("Only an owner or an admin for all servers can pick another one.");
  expect(page().queryByRole("combobox", { name: "Discord server" })).toBeNull();
  expect(page().queryAllByRole("link")).toEqual([]);
  expect(page().getAllByRole("button").map((one) => one.textContent)).toEqual(["Disconnect"]);
  expect(page().queryByText(/token|Creative Corner|Add to Discord/i)).toBeNull();
  // The rest of the part is theirs.
  expect(page().getAllByRole("switch")).toHaveLength(9);
  fireEvent.click(page().getByRole("switch", { name: "Status channel" }));
  press("Save");
  await saveGone();
  expect((await api.settings("survival")).discord.status).toBe(false);
});

test("ending the connection can be taken back before it is saved, with the channel and the role", async () => {
  await asAdmin(() => api.saveSettings("survival", { discord: { giveRole: true, role: "000000000000000115", channel: "000000000000000105" } }));
  open();
  await screen.findByText("Mossfox & Friends");
  press("Disconnect");
  page().getByText("The connection to Mossfox & Friends ends once you save. Only an owner or an admin for all servers can connect it again.");
  expect(page().queryByRole("switch")).toBeNull();
  button("Save");
  expect(document.activeElement).toBe(button("Keep connection"));
  press("Keep connection");
  await saveGone();
  expect(document.activeElement).toBe(button("Disconnect"));
  expect([page().getByRole("combobox", { name: "Role" }).textContent, page().getByRole("combobox", { name: "Channel" }).textContent]).toEqual([expect.stringContaining("@Player"), expect.stringContaining("#server-log")]);
  press("Disconnect");
  press("Discard");
  await saveGone();
  button("Disconnect");
});

test("what they picked before ending the connection comes back with it", async () => {
  await asAdmin(() => api.saveSettings("survival", { discord: { giveRole: true } }));
  open();
  await screen.findByText("Mossfox & Friends");
  const shown = () => ["Channel", "Role"].map((name) => page().getByRole("combobox", { name }).textContent);
  for (const [name, option] of [["Channel", /#server-log/], ["Role", /@Player/]] as const) {
    fireEvent.click(page().getByRole("combobox", { name }));
    fireEvent.click((await screen.findAllByRole("option", { name: option })).at(-1)!);
  }
  const picked = shown();
  expect(picked).toEqual([expect.stringContaining("#server-log"), expect.stringContaining("@Player")]);
  press("Disconnect");
  press("Keep connection");
  expect(shown()).toEqual(picked);
  // After Discard they are gone for good.
  press("Disconnect");
  press("Discard");
  await saveGone();
  press("Disconnect");
  press("Keep connection");
  await saveGone();
  expect(shown()).not.toEqual(picked);
});

const ban = () => page().getByRole<HTMLButtonElement>("switch", { name: "Ban in Discord too" });
const ON = "Only an owner or an admin for all servers can turn it on.";

test("bans in Discord: they switch it off and take that back, and once it is saved they cannot switch it on", async () => {
  const sent = vi.spyOn(api, "saveSettings");
  open();
  await screen.findByText("Mossfox & Friends");
  expect([ban().disabled, ban().getAttribute("aria-checked")]).toEqual([false, "true"]);
  expect(page().queryByText(/can turn it on/)).toBeNull();
  fireEvent.click(ban());
  page().getByText(/Once you save, only an owner or an admin for all servers can turn it on again\.$/);
  fireEvent.click(ban());
  await saveGone();
  fireEvent.click(ban());
  press("Save");
  await saveGone();
  expect(sent.mock.calls).toEqual([["survival", { discord: { ban: false } }]]);
  expect([ban().disabled, ban().getAttribute("aria-checked")]).toEqual([true, "false"]);
  expect(document.getElementById(ban().getAttribute("aria-describedby")!)!.textContent).toContain(ON);
  await expect(api.saveSettings("survival", { discord: { ban: true } })).rejects.toThrow("Not allowed");
});

test("bans switched on again while off is being saved are off after it, and nothing is stuck", async () => {
  const sent = vi.spyOn(api, "saveSettings");
  open();
  await screen.findByText("Mossfox & Friends");
  fireEvent.click(ban());
  press("Save");
  fireEvent.click(ban());
  expect(ban().getAttribute("aria-checked")).toBe("true");
  await vi.waitFor(() => expect(ban().disabled).toBe(true));
  await saveGone();
  expect(ban().getAttribute("aria-checked")).toBe("false");
  fireEvent.click(page().getByRole("switch", { name: "Status channel" }));
  press("Save");
  await saveGone();
  expect(sent.mock.calls).toEqual([["survival", { discord: { ban: false } }], ["survival", { discord: { status: false } }]]);
  expect((await api.settings("survival")).discord).toMatchObject({ ban: false, status: false });
});

test("bans switched off elsewhere while the switch has the focus: the one above it takes it", async () => {
  open();
  await screen.findByText("Mossfox & Friends");
  ban().focus();
  await act(() => api.saveSettings("survival", { discord: { ban: false } }));
  await vi.waitFor(() => expect(ban().disabled).toBe(true));
  expect(document.activeElement).toBe(page().getByRole("switch", { name: "/report" }));
});

test("taking the end of the connection back brings bans back as they were shown", async () => {
  const sent = vi.spyOn(api, "saveSettings");
  open();
  await screen.findByText("Mossfox & Friends");
  press("Disconnect");
  press("Keep connection");
  await saveGone();
  expect(ban().getAttribute("aria-checked")).toBe("true");
  fireEvent.click(ban());
  press("Disconnect");
  press("Keep connection");
  expect(ban().getAttribute("aria-checked")).toBe("false");
  press("Save");
  await saveGone();
  expect(sent.mock.calls).toEqual([["survival", { discord: { ban: false } }]]);
});

test("once it is saved it is over, one line says who can connect it, and they cannot", async () => {
  open();
  await screen.findByText("Mossfox & Friends");
  const { guild } = (await api.settings("survival")).discord;
  const sent = vi.spyOn(api, "saveSettings");
  press("Disconnect");
  press("Save");
  await screen.findByText(`This server is not connected to a Discord server. ${others} can connect it.`, {}, { timeout: 3000 });
  expect(sent.mock.calls).toEqual([["survival", { discord: { guild: null } }]]);
  await saveGone();
  expect(page().queryAllByRole("button")).toEqual([]);
  expect(page().queryAllByRole("link")).toEqual([]);
  expect(state()).toBe("Online");
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
  await expect(api.saveSettings("survival", { discord: { guild } })).rejects.toThrow("Not allowed");
});

test("while it saves it cannot be taken back, and a save that failed leaves both ways open", async () => {
  open();
  await screen.findByText("Mossfox & Friends");
  let fail = () => {};
  vi.spyOn(api, "saveSettings").mockReturnValue(new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  press("Disconnect");
  press("Save");
  await vi.waitFor(() => expect(button("Keep connection").hasAttribute("disabled")).toBe(true));
  await act(async () => fail());
  await vi.waitFor(() => expect(button("Keep connection").hasAttribute("disabled")).toBe(false));
  page().getByText(/^The connection to Mossfox & Friends ends once you save/);
  button("Save");
  press("Keep connection");
  await saveGone();
});

test("a connection that ends elsewhere gives the focus to the title of the part", async () => {
  open();
  await screen.findByText("Mossfox & Friends");
  button("Disconnect").focus();
  await act(() => api.saveSettings("survival", { discord: { guild: null } }));
  await screen.findByText(/^This server is not connected/);
  expect(document.activeElement?.textContent).toBe("Only for Survival");
});

test("a Discord server the bot has left has no name, and can still be let go", async () => {
  dev!.bot("alone");
  open();
  await screen.findByText(`The bot has left the Discord server this one was connected to. ${others} can add it again.`);
  page().getByText("No longer there");
  expect(page().queryAllByRole("link")).toEqual([]);
  press("Disconnect");
  page().getByText(/^The connection ends once you save/);
  expect(page().queryByText(/^The bot has left/)).toBeNull();
  press("Save");
  await screen.findByText(/^This server is not connected/, {}, { timeout: 3000 });
});

test("without a bot one line says who sets it up, also when it goes while the page is open", async () => {
  open();
  const toggle = await screen.findByRole("switch", { name: "Status channel" });
  toggle.focus();
  act(() => dev!.bot("none"));
  await screen.findByText("There is no Discord bot yet. The main owner can set one up.");
  expect(document.activeElement?.textContent).toBe("Only for Survival");
  expect(page().getAllByRole("heading").map((title) => title.textContent)).toEqual(["Discord", "Only for Survival"]);
  expect([page().queryAllByRole("button"), page().queryAllByRole("link"), page().queryAllByRole("textbox"), state()]).toEqual([[], [], [], undefined]);
});

test("a bot that was never online says so without a way to it", async () => {
  await asAdmin(async () => {
    dev!.bot("none");
    await api.setDiscordToken("wrong.one.here");
  }, "owner");
  open();
  await screen.findByText(`The bot is not online yet. ${others} can check why.`);
  await screen.findByText("Token refused", {}, { timeout: 3000 });
  expect(document.querySelector("dl.settings__fact dd")!.className).toBe("bad");
  expect([page().queryAllByRole("button"), page().queryAllByRole("link")]).toEqual([[], []]);
});

test("an offline bot and rights it lacks are said without a button or an invite", async () => {
  dev!.bot("offline");
  open();
  await screen.findByText("The bot is offline, so none of this works right now.");
  expect(state()).toBe("Offline");
  expect(page().queryByRole("button", { name: "See the bot" })).toBeNull();
  act(() => {
    dev!.triggers.rolesOff.run();
    dev!.triggers.discordBansOff.run();
  });
  fireEvent.click(page().getByRole("switch", { name: "Role for players" }));
  await screen.findByText(`The bot may not give roles there yet. ${others} can allow it.`);
  await screen.findByText(`The bot may not ban anyone there yet. ${others} can allow it.`);
  expect(page().queryAllByRole("link")).toEqual([]);
});

test("without a bot the line in their settings says who can set one up and leads nowhere", async () => {
  dev!.bot("none");
  open("/settings");
  const line = await screen.findByText(/^A Discord bot can take join requests/);
  expect(line.textContent).toContain("The main owner can set one up.");
  expect(within(line).queryByRole("link")).toBeNull();
});

test("who manages only this server reads why there is no /whitelist too", async () => {
  dev!.botAddress();
  open();
  await screen.findByText(/^Players do not see \/whitelist in Discord yet/);
});

test("who manages only some servers never hears that anyone can add the bot", async () => {
  dev!.botPublic();
  open();
  await screen.findByText("Mossfox & Friends");
  expect((await api.discord())!.isPublic).toBeNull();
  expect(page().queryByText(/Anyone can add/)).toBeNull();
});

test("their Discord server shows its id only beside another one of the same name that they see", async () => {
  const bot = (await api.discord())!;
  const [own] = bot.guilds;
  const discord = vi.spyOn(api, "discord").mockResolvedValue({ ...bot, guilds: [own, { ...own, id: "000000000000000009", name: own.name.toLowerCase() }] });
  open();
  const id = await screen.findByText(`ID ${own.id}`);
  // Read with the name by the button too.
  expect(document.getElementById(button("Disconnect").getAttribute("aria-describedby")!)!.contains(id)).toBe(true);
  discord.mockResolvedValue(bot);
  act(() => dev!.botPublic());
  await vi.waitFor(() => expect(screen.queryByText(/^ID /)).toBeNull());
});
