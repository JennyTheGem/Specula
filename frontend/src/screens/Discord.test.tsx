import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev } from "../api";
import { DEFAULT_SERVER_DISCORD } from "../api/discord";
import App from "../App";
import { toast } from "../components/beyond/primitives/toast";
import { getToasts } from "../components/beyond/primitives/toast/toastQueue";
import DiscordSection from "../components/settings/DiscordSection";
import i18n from "../i18n";
import { applyEvent, setSession, useStore } from "../store";

const signIn = (name: string, typedAt = Date.now()) => localStorage.setItem("specula-sample-session", name === "admin" || name === "owner" ? JSON.stringify({ name, admin: true, typedAt }) : name);

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  // jsdom has none.
  Element.prototype.scrollIntoView = () => {};
  await i18n.changeLanguage("en");
  dev!.reset();
  toast.clear();
  signIn("owner");
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(path = "/servers/survival/discord") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers", path] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return { path: () => router.state.location.pathname, back: () => act(() => void router.navigate(-1)) };
}
const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => {
  button(name).focus();
  fireEvent.click(button(name));
};
const token = () => screen.getByLabelText<HTMLInputElement>("Bot token");
const botTitle = () => screen.getByRole("heading", { name: "One bot for all servers" });
const parts = () => screen.getAllByRole("heading", { level: 2 }).map((title) => title.textContent);
const question = () => screen.queryByRole("alertdialog", { name: "Leave without saving?" });

test("without a token it asks for one, checks it, and the field is gone once it is saved", async () => {
  dev!.bot("none");
  const sent = vi.spyOn(api, "setDiscordToken");
  open();
  await screen.findByRole("heading", { name: "Set up the bot" });
  expect(parts()).toEqual(["One bot for all servers", "Only for Survival"]);
  screen.getByText("Nothing to set yet. The bot needs its token first.");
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
  expect(parts()).toEqual(["Only for Survival", "One bot for all servers"]);
  expect(document.body.innerHTML).not.toContain("one.two.three");
  await vi.waitFor(() => expect(document.activeElement).toBe(botTitle()));
  await screen.findByText("Online", {}, { timeout: 3000 });
});

test("replacing asks for the password when it was typed long ago, and gives the focus back", async () => {
  signIn("owner", 0);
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
  await vi.waitFor(() => expect(document.activeElement).toBe(botTitle()));
});

test("a token that is gone already counts as removed", async () => {
  vi.spyOn(api, "removeDiscordToken").mockRejectedValue(new ApiError("unknown"));
  open();
  await screen.findByText(/^Set on/);
  press("Remove token");
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove token" }));
  await vi.waitFor(() => expect(getToasts().at(-1)?.message).toBe("The token is removed and the bot is offline"));
});

test("a new token that Discord refuses takes the bot of the old one off the page", async () => {
  open();
  await screen.findByText("Name in Discord");
  await act(() => api.setDiscordToken("wrong.one.here"));
  await screen.findByText("Token refused", {}, { timeout: 3000 });
  screen.getByText("The bot is not online yet, so there is no Discord server to pick.");
  expect([screen.queryByText("Name in Discord"), screen.queryByRole("link", { name: /^Add to Discord/ }), screen.queryByRole("switch")]).toEqual([null, null, null]);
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
  open("/servers/survival/discord");
  await screen.findByText(/is not online yet/);
  expect(screen.queryByText(/has left the Discord server/)).toBeNull();
});

test("a Discord server the bot has left can be let go and picked again, the select stays", async () => {
  dev!.bot("alone");
  open("/servers/survival/discord");
  const picker = () => screen.getByRole("combobox", { name: "Discord server" });
  await screen.findByText(/The bot has left the Discord server you picked/);
  fireEvent.click(picker());
  fireEvent.click(await screen.findByRole("option", { name: "None" }));
  await screen.findByRole("button", { name: "Save" });
  fireEvent.click(picker());
  fireEvent.click(await screen.findByRole("option", { name: "No longer there" }));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
});

test("a channel for the messages can be picked, an open one warns, and one that is gone says so", async () => {
  const sent = vi.spyOn(api, "saveSettings");
  open();
  const picker = () => screen.getByRole("combobox", { name: "Channel" });
  const pick = async (name: string) => {
    fireEvent.click(picker());
    fireEvent.click(await screen.findByRole("option", { name }));
  };
  await screen.findByText(/At first only admins/);
  expect(picker().textContent).toContain("The bot's own channel");
  await pick("#server-log");
  expect(screen.queryByText(/Everyone in the Discord server/)).toBeNull();
  await pick("#general");
  screen.getByText(/they also see when the server crashed/);
  fireEvent.click(screen.getByRole("switch", { name: "Server crashed" }));
  screen.getByText("Everyone in the Discord server can read this channel.");
  fireEvent.click(screen.getByRole("switch", { name: "Server crashed" }));
  fireEvent.click(button("Save"));
  await vi.waitFor(() => expect(sent.mock.calls).toEqual([["survival", { discord: { channel: "000000000000000102" } }]]));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull(), { timeout: 3000 });
  act(() => dev!.triggers.channelGone.run(dev!.servers()[0]));
  await screen.findByText(/Nothing is posted until you pick another one/);
  expect(picker().textContent).toContain("No longer available");
  await pick("The bot's own channel");
  expect(screen.queryByText(/Nothing is posted until/)).toBeNull();
  // It can be put back, as the saved one.
  await pick("No longer available");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
});

test("another Discord server has its own channels, and going back brings the saved one back", async () => {
  await api.saveSettings("survival", { discord: { channel: "000000000000000105" } });
  open();
  const pick = async (box: string, name: string) => {
    fireEvent.click(await screen.findByRole("combobox", { name: box }));
    fireEvent.click(await screen.findByRole("option", { name }));
  };
  await pick("Discord server", "Creative Corner");
  const picker = screen.getByRole("combobox", { name: "Channel" });
  expect(picker.textContent).toContain("The bot's own channel");
  fireEvent.click(picker);
  expect(within(await screen.findByRole("listbox", { name: "Channel" })).getAllByRole("option").map((one) => one.textContent)).toEqual(["The bot's own channel", "#general"]);
  fireEvent.keyDown(picker, { key: "Escape" });
  await pick("Discord server", "Mossfox & Friends");
  expect(screen.getByRole("combobox", { name: "Channel" }).textContent).toContain("#server-log");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
});

test("a channel another admin saves does not show up in the other Discord server picked here", async () => {
  open();
  fireEvent.click(await screen.findByRole("combobox", { name: "Discord server" }));
  fireEvent.click(await screen.findByRole("option", { name: "Creative Corner" }));
  const status = screen.getByRole("switch", { name: "Status channel" });
  await act(() => api.saveSettings("survival", { discord: { channel: "000000000000000102", status: false } }));
  await vi.waitFor(() => expect(status.getAttribute("aria-checked")).toBe("false"));
  expect(screen.getByRole("combobox", { name: "Channel" }).textContent).toContain("The bot's own channel");
  expect(screen.queryByText(/Nothing is posted until/)).toBeNull();
});

test("a channel picked but not saved is let go when another admin changes the Discord server", async () => {
  open();
  const picker = () => screen.getByRole("combobox", { name: "Channel" });
  await screen.findByText(/At first only admins/);
  fireEvent.click(picker());
  fireEvent.click(await screen.findByRole("option", { name: "#general" }));
  button("Save");
  await act(() => api.saveSettings("survival", { discord: { guild: "000000000000000002" } }));
  await vi.waitFor(() => expect(screen.getByRole("combobox", { name: "Discord server" }).textContent).toContain("Creative Corner"));
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull(), { timeout: 3000 });
  expect(picker().textContent).toContain("The bot's own channel");
  expect(screen.queryByText(/Nothing is posted until/)).toBeNull();
});

const roleBox = () => screen.getByRole("combobox", { name: "Role" });
const pickIn = async (box: string, name: string | RegExp) => {
  fireEvent.click(await screen.findByRole("combobox", { name: box }));
  fireEvent.click(await screen.findByRole("option", { name }));
};
const saveGone = () => vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull(), { timeout: 3000 });

test("a role for players is off at first, one with power cannot be picked, and what is saved comes back", async () => {
  const sent = vi.spyOn(api, "saveSettings");
  open();
  const toggle = await screen.findByRole("switch", { name: "Role for players" });
  expect([toggle.getAttribute("aria-checked"), screen.queryByRole("combobox", { name: "Role" })]).toEqual(["false", null]);
  fireEvent.click(toggle);
  expect(roleBox().textContent).toContain("A new role from the bot");
  screen.getByText(/without any rights/);
  fireEvent.click(roleBox());
  const list = await screen.findByRole("listbox", { name: "Role" });
  expect(within(list).getAllByRole("option").map((one) => [one.getAttribute("aria-label") ?? one.querySelector("[class*=label]")?.textContent, one.getAttribute("aria-disabled")])).toEqual([["A new role from the bot", null], ["@Admin", "true"], ["@Founder", null], ["@Moderator", "true"], ["@Builder", null], ["@Player", null]]);
  fireEvent.click(within(list).getByRole("option", { name: "@Moderator" }));
  expect(roleBox().textContent).toContain("A new role from the bot");
  fireEvent.click(within(list).getByRole("option", { name: "@Player" }));
  // Off takes the pick along, so nothing unseen is left to save.
  fireEvent.click(toggle);
  await saveGone();
  fireEvent.click(toggle);
  await pickIn("Role", "@Player");
  press("Save");
  await vi.waitFor(() => expect(sent.mock.calls).toEqual([["survival", { discord: { giveRole: true, role: "000000000000000115" } }]]));
  await saveGone();
  cleanup();
  open();
  await vi.waitFor(() => expect(roleBox().textContent).toContain("@Player"));
});

test("a role that is too high, got power or is gone says so, also while something else is changed", async () => {
  await api.saveSettings("survival", { discord: { giveRole: true, role: "000000000000000115" } });
  open();
  fireEvent.click(await screen.findByRole("switch", { name: "Status channel" }));
  const step = () => act(() => dev!.triggers.roleStep.run(dev!.servers()[0]));
  step();
  await screen.findByText(/drag the bot's role above it/);
  await act(() => api.saveSettings("survival", { discord: { report: false } }));
  await vi.waitFor(() => expect(screen.getByRole("switch", { name: "/report" }).getAttribute("aria-checked")).toBe("false"));
  screen.getByText(/drag the bot's role above it/);
  step();
  await screen.findByText(/every player would get them/);
  expect(roleBox().textContent).toContain("@Player");
  // The saved one can be put back.
  await pickIn("Role", "A new role from the bot");
  await pickIn("Role", "@Player");
  step();
  await screen.findByText(/This role was deleted in Discord/);
  expect(roleBox().textContent).toContain("No longer available");
  expect(screen.getByRole("switch", { name: "Status channel" }).getAttribute("aria-checked")).toBe("false");
  step();
  await vi.waitFor(() => expect(screen.queryByText(/This role was deleted/)).toBeNull());
  expect(roleBox().textContent).toContain("@Player");
});

test("another Discord server has its own roles, going back brings the saved one, and a missing right offers one link for all", async () => {
  await api.saveSettings("survival", { discord: { giveRole: true, role: "000000000000000115" } });
  open();
  await pickIn("Discord server", "Creative Corner");
  expect(roleBox().textContent).toContain("A new role from the bot");
  fireEvent.click(screen.getByRole("switch", { name: "Ban in Discord too" }));
  const rights = (name: RegExp) => new URL(screen.getByRole("link", { name }).getAttribute("href")!).searchParams.get("permissions");
  expect([rights(/^Allow roles in Discord/), rights(/^Give it the right in Discord/), rights(/^Add to Discord/)]).toEqual(["269487124", "269487124", "1051664"]);
  expect(new URL(screen.getByRole("link", { name: /^Allow roles in Discord/ }).getAttribute("href")!).searchParams.get("guild_id")).toBe("000000000000000002");
  fireEvent.click(screen.getByRole("switch", { name: "Ban in Discord too" }));
  expect(rights(/^Allow roles in Discord/)).toBe("269487120");
  fireEvent.click(screen.getByRole("switch", { name: "Ban in Discord too" }));
  await pickIn("Discord server", "Mossfox & Friends");
  expect(roleBox().textContent).toContain("@Player");
  expect(screen.queryByRole("link", { name: /^Allow roles in Discord/ })).toBeNull();
  await saveGone();
});

test("a role picked but not saved is let go when another admin changes the Discord server", async () => {
  open();
  fireEvent.click(await screen.findByRole("switch", { name: "Role for players" }));
  await pickIn("Role", "@Builder");
  await act(() => api.saveSettings("survival", { discord: { guild: "000000000000000002" } }));
  await vi.waitFor(() => expect(screen.getByRole("combobox", { name: "Discord server" }).textContent).toContain("Creative Corner"));
  expect(roleBox().textContent).toContain("A new role from the bot");
  press("Save");
  await saveGone();
  expect((await api.settings("survival")).discord).toMatchObject({ giveRole: true, role: null });
});

test("a role picked but not saved is let go when another admin switches roles off", async () => {
  await api.saveSettings("survival", { discord: { giveRole: true, role: "000000000000000115" } });
  open();
  await pickIn("Role", "@Builder");
  screen.getByRole("button", { name: "Save" });
  await act(() => api.saveSettings("survival", { discord: { giveRole: false } }));
  await vi.waitFor(() => expect(screen.queryByRole("combobox", { name: "Role" })).toBeNull());
  await saveGone();
  fireEvent.click(screen.getByRole("switch", { name: "Role for players" }));
  expect(roleBox().textContent).toContain("@Player");
});

test.each([false, true])("the role picker goes while it has the focus, list open %s: its switch takes it", async (listOpen) => {
  await api.saveSettings("survival", { discord: { giveRole: true } });
  open();
  const toggle = await screen.findByRole("switch", { name: "Role for players" });
  roleBox().focus();
  if (listOpen) {
    fireEvent.click(roleBox());
    const list = await screen.findByRole("listbox", { name: "Role" });
    await vi.waitFor(() => expect(list.contains(document.activeElement)).toBe(true));
  }
  await act(() => api.saveSettings("survival", { discord: { giveRole: false } }));
  await vi.waitFor(() => expect(screen.queryByRole("combobox", { name: "Role" })).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(toggle));
});

test.each([
  ["Role for players", /^Allow roles in Discord/, "rolesOff"],
  ["Ban in Discord too", /^Give it the right in Discord/, "discordBansOff"],
] as const)("%s: once the bot has the right its link goes and the switch has the focus", async (name, link, trigger) => {
  await api.saveSettings("survival", { discord: { giveRole: true } });
  open();
  const toggle = await screen.findByRole("switch", { name });
  const flip = () => act(() => dev!.triggers[trigger].run());
  flip();
  (await screen.findByRole("link", { name: link })).focus();
  flip();
  await vi.waitFor(() => expect(screen.queryByRole("link", { name: link })).toBeNull());
  expect(document.activeElement).toBe(toggle);
});

test("a role picked but not saved says so when it gets power, and is let go when it is deleted", async () => {
  const bot = (await api.discord())!;
  const saved = { ...DEFAULT_SERVER_DISCORD, guild: bot.guilds[0].id };
  const values = { ...saved, giveRole: true, role: bot.guilds[0].roles.at(-1)!.id };
  const onChange = vi.fn();
  const section = (roles: (typeof bot.guilds)[0]["roles"]) => <DiscordSection serverId="survival" saved={saved} values={values} onChange={onChange} bot={{ ...bot, guilds: [{ ...bot.guilds[0], roles }] }} onBot={() => {}} />;
  const { rerender } = render(section(bot.guilds[0].roles));
  expect(screen.queryByRole("alert")).toBeNull();
  rerender(section(bot.guilds[0].roles.map((role) => ({ ...role, power: true }))));
  await screen.findByText(/every player would get them/);
  expect(onChange).not.toHaveBeenCalled();
  rerender(section([]));
  expect(onChange).toHaveBeenLastCalledWith({ role: null });
  expect(roleBox().textContent).toContain("A new role from the bot");
});

test("each Discord server names its Minecraft servers, an empty one leads to their pages", async () => {
  const { path } = open("/servers/modded/discord");
  const rows = within(await screen.findByRole("list", { name: "Discord servers" })).getAllByRole("listitem");
  expect(within(rows[0]).getByRole("link", { name: "Survival" }).getAttribute("href")).toBe("/servers/survival/discord");
  expect(rows[1].textContent).toContain("No Minecraft server belongs to it yet");
  // The open server is a name, not a link to where one is already.
  expect(document.querySelector(".guilds__without")!.textContent).toContain("Modded");
  expect(within(document.querySelector<HTMLElement>(".guilds__without")!).queryByRole("link", { name: "Modded" })).toBeNull();
  fireEvent.click(within(rows[1]).getByRole("button"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Modded" }));
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Only for Modded"));
  fireEvent.click(within(rows[1]).getByRole("button"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Creative" }));
  await vi.waitFor(() => expect(path()).toBe("/servers/creative/discord"));
  await screen.findByRole("heading", { name: "Only for Creative" });
});

test("the server's part shows its switches only with a Discord server, and leads to the bot", async () => {
  const save = vi.spyOn(api, "saveSettings");
  open("/servers/creative/discord");
  const picker = await screen.findByRole("combobox", { name: "Discord server" });
  expect(screen.queryByRole("switch", { name: "/whitelist" })).toBeNull();
  press("Add the bot to Discord");
  expect(document.activeElement).toBe(botTitle());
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
  act(() => dev!.bot("refused"));
  await screen.findByText(/Discord does not accept this token/);
  press("See the bot");
  expect(document.activeElement).toBe(botTitle());
  act(() => dev!.bot("none"));
  await screen.findByText("Nothing to set yet. The bot needs its token first.");
  expect(screen.queryByRole("combobox", { name: "Discord server" })).toBeNull();
});

test("unsaved changes ask before the nav, the server select and going back, and a new token keeps them", async () => {
  const { path, back } = open();
  fireEvent.click(await screen.findByRole("switch", { name: "Status channel" }));
  const changed = () => screen.getByRole("switch", { name: "Status channel" }).getAttribute("aria-checked");
  expect(changed()).toBe("false");
  const stay = async () => {
    await vi.waitFor(() => expect(question()).not.toBeNull());
    press("Stay");
    await vi.waitFor(() => expect(question()).toBeNull());
    expect([path(), changed()]).toEqual(["/servers/survival/discord", "false"]);
  };
  fireEvent.click(screen.getByRole("link", { name: "Server settings" }));
  await stay();
  back();
  await stay();
  const pick = async () => {
    fireEvent.click(screen.getByRole("combobox", { name: "Server" }));
    fireEvent.click(await screen.findByRole("option", { name: /^Creative/ }));
  };
  await pick();
  await stay();
  act(() => dev!.bot("starting"));
  await screen.findByText("Starting");
  expect(changed()).toBe("false");
  await pick();
  await vi.waitFor(() => expect(question()).not.toBeNull());
  press("Leave");
  await screen.findByRole("heading", { name: "Only for Creative" });
  expect([path(), screen.queryByRole("button", { name: "Save" })]).toEqual(["/servers/creative/discord", null]);
});

test("without a token there is nothing to save, and a change from before waits for the next one", async () => {
  const { path } = open();
  fireEvent.click(await screen.findByRole("switch", { name: "Status channel" }));
  button("Save");
  act(() => dev!.bot("none"));
  await screen.findByText("Nothing to set yet. The bot needs its token first.");
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  act(() => dev!.bot("online"));
  expect((await screen.findByRole("switch", { name: "Status channel" })).getAttribute("aria-checked")).toBe("false");
  button("Save");
  act(() => dev!.bot("none"));
  await screen.findByRole("heading", { name: "Set up the bot" });
  fireEvent.click(screen.getByRole("link", { name: "Server settings" }));
  await vi.waitFor(() => expect(path()).toBe("/servers/survival/settings"));
  expect(question()).toBeNull();
});

test.each(["mira", "jonas"])("%s is led from the page to the dashboard and gets no entry", async (name) => {
  signIn(name);
  const { path } = open();
  await screen.findByRole("heading", { name: "Survival" });
  expect(path()).toBe("/servers/survival");
  expect(screen.queryByRole("link", { name: "Discord" })).toBeNull();
});

test("without the admin role, and without its server, the page is over, also with unsaved changes", async () => {
  const { path } = open();
  fireEvent.click(await screen.findByRole("switch", { name: "Status channel" }));
  act(() => setSession({ status: "signedIn", confirmedFor: 0, account: { id: "a4", name: "admin", admin: false, servers: { survival: "moderator" }, ownPassword: true } }));
  await screen.findByRole("heading", { name: "Survival" });
  expect([path(), question()]).toEqual(["/servers/survival", null]);
  cleanup();

  signIn("owner");
  useStore.setState({ session: null, servers: [], loaded: false });
  open("/servers/creative/discord");
  await screen.findByRole("heading", { name: "Only for Creative" });
  act(() => applyEvent({ type: "removed", serverId: "creative" }));
  await screen.findByRole("heading", { name: "This server does not exist" });
  cleanup();

  open("/servers/no-such-server/discord");
  await screen.findByRole("heading", { name: "This server does not exist" });
});

test("the old addresses are gone", async () => {
  const { path } = open("/discord");
  await screen.findByRole("heading", { name: "Servers" });
  expect(path()).toBe("/servers");
  cleanup();
  const settings = open("/servers/survival/settings/discord");
  await vi.waitFor(() => expect(settings.path()).toBe("/servers/survival/settings"));
});

test("nothing else can be pressed while a new token from another page is still being saved", async () => {
  open();
  await screen.findByText(/^Set on/);
  act(() => useStore.setState({ running: { "discord/token": { act: "save", late: false } } }));
  // The text is there a moment before the page listens to the store.
  await vi.waitFor(() => {
    for (const name of ["Replace token", "Remove token"]) expect(button(name).hasAttribute("disabled"), name).toBe(true);
  });
  act(() => useStore.setState({ running: {} }));
  expect(button("Remove token").hasAttribute("disabled")).toBe(false);
});

const ban = () => screen.getByRole("switch", { name: "Ban in Discord too" });
const isOn = () => ban().getAttribute("aria-checked");
const savedDiscord = async () => (await api.settings("survival")).discord;

test("the right to ban does not go along to another Discord server, switched on by hand it does, and going back shows the saved one", async () => {
  const sent = vi.spyOn(api, "saveSettings");
  open();
  await pickIn("Discord server", "Creative Corner");
  expect(isOn()).toBe("false");
  await pickIn("Discord server", "Mossfox & Friends");
  expect(isOn()).toBe("true");
  await saveGone();
  // Going back also takes back what was switched here.
  fireEvent.click(ban());
  await pickIn("Discord server", "Creative Corner");
  fireEvent.click(ban());
  await pickIn("Discord server", "Mossfox & Friends");
  expect(isOn()).toBe("true");
  await saveGone();
  // The saved one is on too, and it still has to be sent.
  await pickIn("Discord server", "Creative Corner");
  fireEvent.click(ban());
  press("Save");
  await saveGone();
  expect(sent.mock.calls).toEqual([["survival", { discord: { guild: "000000000000000002", ban: true } }]]);
  expect([isOn(), await savedDiscord()]).toMatchObject(["true", { guild: "000000000000000002", ban: true }]);
  await pickIn("Discord server", "Mossfox & Friends");
  press("Save");
  await saveGone();
  expect(sent.mock.calls.at(-1)).toEqual(["survival", { discord: { guild: "000000000000000001" } }]);
  expect([isOn(), await savedDiscord()]).toMatchObject(["false", { guild: "000000000000000001", ban: false }]);
});

test("bans switched on never land in a Discord server that was not shown, also when the page did not hear of the move", async () => {
  await api.saveSettings("survival", { discord: { ban: false } });
  const sent = vi.spyOn(api, "saveSettings");
  open();
  await screen.findByRole("switch", { name: "Ban in Discord too" });
  const shown = await api.settings("survival");
  vi.spyOn(api, "settings").mockResolvedValue(shown);
  await act(() => api.saveSettings("survival", { discord: { guild: "000000000000000002" } }));
  fireEvent.click(ban());
  press("Save");
  await saveGone();
  expect(sent.mock.calls.at(-1)).toEqual(["survival", { discord: { guild: "000000000000000001", ban: true } }]);
  vi.mocked(api.settings).mockRestore();
  expect(await savedDiscord()).toMatchObject({ guild: "000000000000000001", ban: true });
});

test("bans switched on and not saved are off again when another admin changes the Discord server", async () => {
  await api.saveSettings("survival", { discord: { ban: false } });
  open();
  fireEvent.click(await screen.findByRole("switch", { name: "Ban in Discord too" }));
  button("Save");
  await act(() => api.saveSettings("survival", { discord: { guild: "000000000000000002" } }));
  await vi.waitFor(() => expect(screen.getByRole("combobox", { name: "Discord server" }).textContent).toContain("Creative Corner"));
  await saveGone();
  expect(isOn()).toBe("false");
});

test("what the invite asks for stands below it", async () => {
  open();
  const { nextElementSibling: list } = await screen.findByText("It needs these permissions when you invite it");
  expect([...list!.children].map((one) => one.textContent!.split(",")[0])).toEqual(["View Channels", "Manage Channels", "Send Messages", "Connect", "Use slash commands"]);
});

test.each(["admin", "owner"])("only the main owner has the token: %s", async (name) => {
  signIn(name);
  open();
  await screen.findByText("Name in Discord");
  const theirs = name === "owner";
  expect(["Replace token", "Remove token"].map((one) => screen.queryByRole("button", { name: one }) !== null)).toEqual([theirs, theirs]);
  expect(screen.queryByText("Only the main owner can replace or remove it.") === null).toBe(theirs);
  screen.getByText(/^Set on/);
  // What is left for the others to change is not for all servers.
  expect(screen.queryByText("What you change here applies to all your Minecraft servers.") !== null).toBe(theirs);
  // All the rest is for both.
  screen.getByRole("link", { name: /^Add to Discord/ });
  screen.getByRole("list", { name: "Discord servers" });
  act(() => dev!.bot("refused"));
  await screen.findByText(theirs ? /Get a new one and replace it here/ : /The main owner has to set a new one/);
});

test("another owner is no main owner, and without a token reads who sets one up", async () => {
  signIn("admin");
  dev!.bot("none");
  open();
  await screen.findByRole("heading", { name: "Only for Survival" });
  act(() => setSession({ status: "signedIn", confirmedFor: 600_000, account: { id: "a4", name: "cora", admin: true, coOwner: true, servers: {}, ownPassword: true } }));
  const part = within(botTitle().closest("section")!);
  part.getByText("There is no Discord bot yet. The main owner can set one up.");
  expect([part.queryAllByRole("button"), part.queryAllByRole("link"), screen.queryByLabelText("Bot token")]).toEqual([[], [], null]);
});

test.each([true, false])("handed over while the page is open, token saved: %s, the field is gone at once and the title has the focus", async (there) => {
  if (!there) dev!.bot("none");
  open();
  if (there) {
    await screen.findByText(/^Set on/);
    press("Replace token");
  }
  (await screen.findByLabelText("Bot token")).focus();
  fireEvent.change(token(), { target: { value: "one.two.three" } });
  act(() => applyEvent({ type: "owner", id: "a4" }));
  expect(screen.queryByLabelText("Bot token")).toBeNull();
  expect(document.activeElement).toBe(botTitle());
  act(() => applyEvent({ type: "owner", id: "a1" }));
  // Nothing typed is left.
  if (!there) expect(token().value).toBe("");
  else expect(screen.queryByLabelText("Bot token")).toBeNull();
});

test.each([
  ["Remove token", false, "Cancel"],
  ["Remove token", true, "Cancel"],
  ["Replace token", true, "Cancel"],
  ["Remove token", false, "Remove token"],
] as const)("handed over while a question is open: %s, password typed long ago: %s, answered with %s, the title has the focus", async (name, longAgo, answer) => {
  signIn("owner", longAgo ? 0 : undefined);
  vi.spyOn(api, "removeDiscordToken").mockRejectedValue(new ApiError("forbidden"));
  open();
  await screen.findByText(/^Set on/);
  press(name);
  if (name === "Replace token") {
    fireEvent.change(token(), { target: { value: "one.two.three" } });
    press("Save token");
  }
  const dialog = await screen.findByRole("alertdialog");
  await vi.waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  act(() => applyEvent({ type: "owner", id: "a4" }));
  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.click(within(dialog).getByRole("button", { name: answer }));
  await vi.waitFor(() => expect(document.activeElement).toBe(botTitle()));
  if (answer !== "Cancel") await vi.waitFor(() => expect(getToasts()[0]?.message).toBe("Only the main owner can change the bot token."));
});

test.each([
  ["unreachable", "Could not reach Specula. Try again."],
  ["wait", "Specula is busy right now. Try again in a moment."],
  ["failed", "The changes were not saved. Try again."],
] as const)("changes that fail with %s say why", async (code, text) => {
  vi.spyOn(api, "saveSettings").mockRejectedValue(new ApiError(code));
  open();
  fireEvent.click(await screen.findByRole("switch", { name: "Status channel" }));
  press("Save");
  await vi.waitFor(() => expect(getToasts()[0]?.message).toBe(text));
  button("Save");
});

test.each([
  ["forbidden", "Only the main owner can change the bot token."],
  ["busy", "Specula is busy right now. Try again in a moment."],
  ["wait", "Specula is busy right now. Try again in a moment."],
  ["unreachable", "Could not reach Specula. Try again."],
  ["late", "Could not reach Specula. Try again."],
  ["failed", "The token was not saved. Try again."],
] as const)("a token that fails with %s says why, and stays to send again", async (code, text) => {
  dev!.bot("none");
  vi.spyOn(api, "setDiscordToken").mockRejectedValue(new ApiError(code));
  open();
  fireEvent.change(await screen.findByLabelText("Bot token"), { target: { value: "one.two.three" } });
  press("Save token");
  await vi.waitFor(() => expect(getToasts().at(-1)?.message).toBe(text));
  expect(token().value).toBe("one.two.three");
  expect(JSON.stringify(getToasts())).not.toContain("one.two");
});

test("a token that is saved is out of the field, also while no live data comes", async () => {
  dev!.bot("none");
  vi.spyOn(api, "setDiscordToken").mockResolvedValue();
  open();
  fireEvent.change(await screen.findByLabelText("Bot token"), { target: { value: "one.two.three" } });
  press("Save token");
  await vi.waitFor(() => expect(token().value).toBe(""));
});

const NO_ADDRESS = /^Players do not see \/whitelist in Discord yet, because Specula has no public address\./;

test("without a public address the line to pick a Discord server promises no /whitelist", async () => {
  dev!.botAddress();
  open("/servers/creative/discord");
  await screen.findByText("Pick one to get messages. Is yours missing?");
});

test("without a public address a line under the /whitelist switch says why, while the switch is on", async () => {
  open();
  const whitelist = await screen.findByRole("switch", { name: "/whitelist" });
  expect(screen.queryByText(NO_ADDRESS)).toBeNull();
  act(() => dev!.botAddress());
  const line = await screen.findByText(NO_ADDRESS);
  expect(line.previousElementSibling!.contains(whitelist)).toBe(true);
  expect(line.querySelector("a, button")).toBeNull();
  fireEvent.click(whitelist);
  expect(screen.queryByText(NO_ADDRESS)).toBeNull();
  fireEvent.click(whitelist);
  screen.getByText(NO_ADDRESS);
  act(() => dev!.botAddress());
  await vi.waitFor(() => expect(screen.queryByText(NO_ADDRESS)).toBeNull());
});

const PUBLIC = "Anyone can add this bot to their own Discord server";
const portal = (around: HTMLElement) => within(around).getByRole("link", { name: /^Discord Developer Portal/ });

test.each(["owner", "finja", "admin"])("while anyone can add the bot %s reads how to change that, and it goes by itself", async (name) => {
  signIn(name);
  open();
  await screen.findByText("Name in Discord");
  expect(screen.queryByText(PUBLIC)).toBeNull();
  act(() => dev!.botPublic());
  const alert = (await screen.findByText(PUBLIC)).closest<HTMLElement>("[role=alert]")!;
  // Discord refuses the other order.
  expect(within(alert).getAllByRole("listitem").map((step) => step.textContent!.trim())).toEqual(["Under Installation, set Install Link to None and save.", "Under Bot, switch Public Bot off and save."]);
  expect(portal(alert).getAttribute("href")).toBe("https://discord.com/developers/applications");
  // Back from the portal the focus is still on its link.
  portal(alert).focus();
  act(() => dev!.botPublic());
  await vi.waitFor(() => expect(screen.queryByText(PUBLIC)).toBeNull());
  expect(document.activeElement?.textContent).toMatch(name === "owner" ? /^Replace token/ : /^Add to Discord/);
});

test.each(["offline", "refused"] as const)("while the bot is %s the warning promises only what comes once it is online", async (kind) => {
  dev!.bot(kind);
  dev!.botPublic();
  open();
  const alert = (await screen.findByText(PUBLIC)).closest<HTMLElement>("[role=alert]")!;
  within(alert).getByText(/The bot checks this every minute while it is online/);
});

test("no warning while Discord did not say whether anyone can add the bot", async () => {
  const bot = (await api.discord())!;
  vi.spyOn(api, "discord").mockResolvedValue({ ...bot, isPublic: null });
  open();
  await screen.findByText("Name in Discord");
  expect(screen.queryByText(PUBLIC)).toBeNull();
});

test("the way to a token makes the bot private before the token is copied", async () => {
  dev!.bot("none");
  open();
  const steps = within(await screen.findByRole("region", { name: "Set up the bot" })).getAllByRole("listitem");
  expect(steps.map((step) => step.textContent!.trim().split(" ").slice(0, 3).join(" "))).toEqual(["Create an application", "Under Installation, set", "Under Bot, switch", "On the same", "Copy the token"]);
});

test("Discord servers of the same name show their id, in the list and in the choice, others do not", async () => {
  const bot = (await api.discord())!;
  const [first, other] = bot.guilds;
  const twin = { ...first, id: "000000000000000009", name: ` ${first.name.toUpperCase()} `, servers: [] };
  const discord = vi.spyOn(api, "discord").mockResolvedValue({ ...bot, guilds: [first, other, twin] });
  open();
  const rows = within(await screen.findByRole("list", { name: "Discord servers" })).getAllByRole("listitem");
  expect(rows.map((row) => /ID \d+/.exec(row.textContent!)?.[0])).toEqual([`ID ${first.id}`, undefined, `ID ${twin.id}`]);
  within(rows[2]).getByRole("button", { name: /^Assign a Minecraft server to .*ID 000000000000000009$/ });
  const box = screen.getByRole("combobox", { name: "Discord server" });
  const described = (one: Element) => one.getAttribute("aria-describedby")?.split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");
  expect(described(box)).toBe(`ID ${first.id}. Several Minecraft servers can share one.`);
  fireEvent.click(box);
  const options = await screen.findAllByRole("option");
  expect(options.map((one) => described(one))).toEqual([undefined, `ID ${first.id}`, undefined, `ID ${twin.id}`]);
  // The other one is renamed in Discord.
  discord.mockResolvedValue(bot);
  act(() => dev!.botPublic());
  await vi.waitFor(() => expect(screen.queryAllByText(/ID 0/)).toEqual([]));
});
