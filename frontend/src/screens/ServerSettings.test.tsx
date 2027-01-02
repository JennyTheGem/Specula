import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { testIcon } from "../../../shared/testIcon.ts";
import { api, dev } from "../api";
import App from "../App";
import { drawIcon } from "../drawIcon";
import i18n from "../i18n";
import { applyEvent, signOut, useStore } from "../store";

vi.mock("../drawIcon", () => ({ drawIcon: vi.fn() }));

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

async function open(id: string, page = "settings") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers", `/servers/${id}/${page}`] });
  render(<RouterProvider router={router} useTransitions={false} />);
  const name = await screen.findByLabelText<HTMLInputElement>("Name");
  const type = (value: string) => fireEvent.change(name, { target: { value } });
  return { name, type, path: () => router.state.location.pathname, back: () => act(() => void router.navigate(-1)) };
}
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const question = () => screen.queryByRole("alertdialog", { name: "Leave without saving?" });
const closing = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

test("only changed fields are sent, and the others follow what is saved elsewhere", async () => {
  const save = vi.spyOn(api, "saveSettings");
  const { name, type } = await open("creative");
  const crash = () => screen.getByRole("switch", { name: "Restart after a crash" });
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  type("Creative 2");
  await act(() => api.setRestartAfterCrash("creative", false));
  await vi.waitFor(() => expect(crash().getAttribute("aria-checked")).toBe("false"));
  expect(name.value).toBe("Creative 2");
  press("Save");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(save.mock.calls).toEqual([["creative", { general: { name: "Creative 2" } }]]);
  expect(useStore.getState().servers.find((s) => s.id === "creative")).toMatchObject({ name: "Creative 2", restartAfterCrash: false });
  await vi.waitFor(() => expect(document.activeElement?.tagName).toBe("H1"));

  // On and off again is no change, so it follows too.
  fireEvent.click(crash());
  fireEvent.click(crash());
  await act(() => api.setRestartAfterCrash("creative", true));
  await vi.waitFor(() => expect(crash().getAttribute("aria-checked")).toBe("true"));
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

test("a picture still being drawn is gone after Discard, and after Save it is the next change", async () => {
  const draws: { resolve: (icon: string) => void; reject: (problem: Error) => void }[] = [];
  vi.mocked(drawIcon).mockImplementation(() => new Promise((resolve, reject) => draws.push({ resolve, reject })));
  await open("creative", "settings/minecraft");
  const line = screen.getByLabelText<HTMLInputElement>("Second line");
  const choose = screen.getByRole("button", { name: /Choose a picture/ });
  const input = choose.parentElement!.querySelector("input")!;
  const pick = () => act(async () => void fireEvent.change(input, { target: { files: [new File(["x"], "sheep.png")] } }));
  const icon = () => screen.queryByRole("img", { name: "Server icon" });
  const bar = () => screen.queryByRole("button", { name: "Save" });

  for (const end of [() => draws[0].resolve(testIcon()), () => draws[1].reject(new Error("no picture"))]) {
    line.focus();
    fireEvent.change(line, { target: { value: "Hello" } });
    await pick();
    press("Discard");
    await act(async () => end());
    expect([bar(), icon(), screen.queryByText(/does not work as a picture/)]).toEqual([null, null, null]);
    expect(choose.dataset.beyStatus).toBeUndefined();
    await vi.waitFor(() => expect(document.activeElement).toBe(line));
  }

  // The message about a file that was refused before goes too.
  fireEvent.change(line, { target: { value: "Hello" } });
  await pick();
  await act(async () => draws[2].reject(new Error("no picture")));
  expect(choose.getAttribute("aria-invalid")).toBe("true");
  press("Discard");
  // The text stays in the page while its space closes.
  await vi.waitFor(() => expect(choose.getAttribute("aria-invalid")).toBeNull());

  fireEvent.change(line, { target: { value: "Hello" } });
  await pick();
  press("Save");
  await vi.waitFor(() => expect(bar()).toBeNull());
  await act(async () => draws[3].resolve(testIcon()));
  expect(icon()).not.toBeNull();
  expect(bar()).not.toBeNull();
});

test("after saving, focus goes back to where the person was", async () => {
  const { name, type } = await open("creative");
  name.focus();
  type("Creative 3");
  const save = screen.getByRole("button", { name: "Save" });
  save.focus();
  fireEvent.click(save);
  await vi.waitFor(() => expect(document.activeElement).toBe(name), 10_000);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
});

test("a save under way is sent once, keeps what is typed meanwhile and answers the question", async () => {
  const answers: ((worked: boolean) => void)[] = [];
  const save = vi.spyOn(api, "saveSettings").mockImplementation(async (id, { general }) => {
    if (!(await new Promise<boolean>((resolve) => answers.push(resolve)))) throw new Error("no");
    const now = await api.settings(id);
    return { ...now, general: { ...now.general, ...general } };
  });
  const { name, type, path } = await open("modded");
  const submit = () => fireEvent.submit(name.closest("form")!);
  const leave = () => fireEvent.click(screen.getByRole("link", { name: "All servers" }));
  type("Modded 2");
  submit();
  submit();
  expect(save).toHaveBeenCalledTimes(1);
  type("Modded 3");
  await act(async () => answers[0](true));
  expect([name.value, save.mock.calls.length]).toEqual(["Modded 3", 1]);

  submit();
  leave();
  expect(question()).toBeNull();
  await act(async () => answers[1](false));
  await vi.waitFor(() => expect(question()).not.toBeNull());
  press("Stay");
  await vi.waitFor(() => expect(question()).toBeNull());

  submit();
  leave();
  expect(path()).toBe("/servers/modded/settings");
  await act(async () => answers[2](true));
  await screen.findByRole("heading", { name: "Servers" });
  expect([path(), question()]).toEqual(["/servers", null]);
});

const tab = (name: RegExp) => screen.getByRole("link", { name });
const pvp = () => screen.getByRole("switch", { name: "Players can hurt each other" });

test("one draft and one save for all tabs, and moving between them never asks", async () => {
  const save = vi.spyOn(api, "saveSettings");
  const { name, type, path, back } = await open("creative");
  expect(tab(/^General/).getAttribute("aria-current")).toBe("page");
  type("Creative 5");
  expect(tab(/^General/).textContent).toContain("Unsaved changes");
  fireEvent.click(tab(/^Minecraft/));
  await vi.waitFor(() => expect(path()).toBe("/servers/creative/settings/minecraft"));
  expect(question()).toBeNull();
  expect(tab(/^Minecraft/).textContent).toBe("Minecraft");
  expect(screen.getByRole("link", { name: "Server settings" }).getAttribute("aria-current")).toBe("page");
  // Not left yet, so half typed.
  const players = screen.getByLabelText<HTMLInputElement>("Most players at once");
  fireEvent.change(players, { target: { value: "33" } });
  fireEvent.click(pvp());
  fireEvent.click(screen.getByRole("switch", { name: "Changing weather" }));
  back();
  await vi.waitFor(() => expect(path()).toBe("/servers/creative/settings"));
  expect(name.value).toBe("Creative 5");
  fireEvent.click(tab(/^Minecraft/));
  await vi.waitFor(() => expect(path()).toBe("/servers/creative/settings/minecraft"));
  expect(players.value).toBe("33");
  fireEvent.blur(players);

  fireEvent.click(screen.getByRole("link", { name: "All servers" }));
  await vi.waitFor(() => expect(question()).not.toBeNull());
  press("Stay");
  await vi.waitFor(() => expect(question()).toBeNull());
  press("Save");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(save.mock.calls).toEqual([["creative", { general: { name: "Creative 5" }, game: { maxPlayers: 33, pvp: true }, rules: { weather: true } }]]);
  expect(tab(/^General/).textContent).toBe("General");
});

test("going back from a tab that has focus moves it to the open tab", async () => {
  const { path, back } = await open("creative");
  fireEvent.click(tab(/^Minecraft/));
  await vi.waitFor(() => expect(path()).toBe("/servers/creative/settings/minecraft"));
  pvp().focus();
  back();
  await vi.waitFor(() => expect(document.activeElement).toBe(tab(/^General/)));
});

test("a mistake on another tab opens that tab, marks it and gets focus, each time", async () => {
  const save = vi.spyOn(api, "saveSettings");
  const { name, type, path } = await open("modded");
  fireEvent.click(tab(/^Minecraft/));
  await vi.waitFor(() => expect(path()).toBe("/servers/modded/settings/minecraft"));
  const pack = screen.getByLabelText<HTMLInputElement>("Resource pack address");
  fireEvent.change(pack, { target: { value: "http://packs.example.org/a.zip" } });
  expect(pack.getAttribute("aria-invalid")).toBeNull();
  expect(tab(/^Minecraft/).textContent).not.toContain("Has an error");
  fireEvent.click(tab(/^General/));
  await vi.waitFor(() => expect(tab(/^Minecraft/).textContent).toContain("Has an error"));
  type("Modded 9");
  for (let i = 0; i < 4; i++) {
    press("Save");
    await vi.waitFor(() => expect(document.activeElement).toBe(pack));
    expect(path()).toBe("/servers/modded/settings/minecraft");
    act(() => pack.blur());
  }
  expect(pack.getAttribute("aria-invalid")).toBe("true");
  // The open tab comes first.
  type("");
  fireEvent.click(tab(/^General/));
  await vi.waitFor(() => expect(path()).toBe("/servers/modded/settings"));
  press("Save");
  await vi.waitFor(() => expect(document.activeElement).toBe(name));
  expect([path(), save.mock.calls]).toEqual(["/servers/modded/settings", []]);
});

test("a message keeps the spaces in front", async () => {
  const save = vi.spyOn(api, "saveSettings");
  await open("creative");
  fireEvent.change(screen.getByLabelText("Second line"), { target: { value: "   Hello  " } });
  press("Save");
  await vi.waitFor(() => expect(save.mock.calls).toEqual([["creative", { game: { messageBottom: "   Hello" } }]]));
});

test("an unknown tab goes to the first one", async () => {
  const { path } = await open("creative", "settings/nope");
  await vi.waitFor(() => expect(path()).toBe("/servers/creative/settings"));
  expect(tab(/^General/).getAttribute("aria-current")).toBe("page");
});

test("a wrong field is marked, gets focus and is not sent", async () => {
  const save = vi.spyOn(api, "saveSettings");
  const { name, type } = await open("modded");
  type("survival");
  press("Save");
  await vi.waitFor(() => expect(document.activeElement).toBe(name));
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getAllByText("Another server has this name")).not.toHaveLength(0);
  press("Discard");
  expect(name.value).toBe("Modded");
  expect(save).not.toHaveBeenCalled();
});

test("leaving with changes asks, by link, by back and when the tab closes", async () => {
  const { name, type, path, back } = await open("modded");
  expect(closing()).toBe(false);
  type("Modded 2");
  expect(closing()).toBe(true);
  fireEvent.click(screen.getByRole("link", { name: "All servers" }));
  await vi.waitFor(() => expect(question()).not.toBeNull());
  press("Stay");
  await vi.waitFor(() => expect(question()).toBeNull());
  expect([path(), name.value]).toEqual(["/servers/modded/settings", "Modded 2"]);

  back();
  await vi.waitFor(() => expect(question()).not.toBeNull());
  expect(path()).toBe("/servers/modded/settings");
  press("Leave");
  await screen.findByRole("heading", { name: "Servers" });
  expect(path()).toBe("/servers");
  expect(closing()).toBe(false);
});

test("a server that is gone takes the open question along", async () => {
  const { type, path } = await open("modded");
  type("Modded 2");
  fireEvent.click(screen.getByRole("link", { name: "All servers" }));
  await vi.waitFor(() => expect(question()).not.toBeNull());
  act(() => applyEvent({ type: "removed", serverId: "modded" }));
  await screen.findByRole("heading", { name: "This server does not exist" });
  await vi.waitFor(() => expect(question()).toBeNull());
  press("See all servers");
  await screen.findByRole("heading", { name: "Servers" });
  expect([path(), closing()]).toEqual(["/servers", false]);
});

test("signing out and leaving in the moment a server goes away ask nothing", async () => {
  const { type, path } = await open("modded");
  type("Modded 2");
  act(() => {
    applyEvent({ type: "removed", serverId: "modded" });
    fireEvent.click(screen.getByRole("link", { name: "All servers" }));
  });
  await screen.findByRole("heading", { name: "Servers" });
  expect(path()).toBe("/servers");
  cleanup();

  const again = await open("creative");
  again.type("Creative 3");
  await act(() => signOut());
  await screen.findByLabelText("Password");
  expect([again.path(), question()]).toEqual(["/login", null]);
});

test.each(["settings", "settings/minecraft"])("a moderator who opens %s is sent to the dashboard and gets no link", async (page) => {
  localStorage.setItem("specula-sample-session", "mira");
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [`/servers/survival/${page}`] });
  render(<RouterProvider router={router} useTransitions={false} />);
  await screen.findByRole("heading", { name: "Survival" });
  expect(router.state.location.pathname).toBe("/servers/survival");
  expect(screen.queryByRole("link", { name: "Server settings" })).toBeNull();
  const [survival] = useStore.getState().servers;
  act(() => applyEvent({ type: "server", server: { ...survival, state: "online", restartNeeded: true } }));
  expect(screen.queryByText(/still running with the old settings/)).toBeNull();
});

test("a running server says that it needs a restart, a stopped one does not", async () => {
  await open("survival");
  const [survival] = useStore.getState().servers;
  const show = (patch: Partial<typeof survival>) => act(() => applyEvent({ type: "server", server: { ...survival, state: "online", ...patch } }));
  const notice = () => screen.queryByText("Survival is still running with the old settings. The new ones apply after a restart.");
  expect(notice()).toBeNull();
  show({ restartNeeded: true });
  expect(notice()).not.toBeNull();
  show({ restartNeeded: true, state: "offline" });
  await vi.waitFor(() => expect(notice()).toBeNull());
});

test("removing asks first, ignores what was changed and lands on the servers page", async () => {
  const { type, path } = await open("modded");
  type("Modded 2");
  press("Remove server");
  press("Cancel");
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(path()).toBe("/servers/modded/settings");
  press("Remove server");
  const dialog = await screen.findByRole("alertdialog", { name: "Remove Modded?" });
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove server" }));
  const heading = await screen.findByRole("heading", { name: "Servers" });
  await vi.waitFor(() => expect(document.activeElement).toBe(heading));
  expect([path(), question(), closing()]).toEqual(["/servers", null, false]);
});

test("whoever went elsewhere during a slow removal stays there", async () => {
  let answer = () => {};
  const real = api.removeServer;
  vi.spyOn(api, "removeServer").mockImplementation(async (id) => {
    await new Promise<void>((resolve) => (answer = resolve));
    await real(id);
  });
  // Adds its own, so the others stay for the next tests.
  await api.addServer({ name: "Short lived", type: "Fabric", version: "26.4.1", memory: 2 });
  const { path } = await open("short-lived");
  press("Remove server");
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove server" }));
  await vi.waitFor(() => expect(api.removeServer).toHaveBeenCalled());
  fireEvent.click(screen.getByRole("link", { name: "Account" }));
  await vi.waitFor(() => expect(path()).toBe("/account"));
  await act(async () => answer());
  await screen.findByText("Short lived is removed");
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(path()).toBe("/account");
});

test("a running server cannot be removed, and the page says why", async () => {
  await open("survival");
  const button = screen.getByRole("button", { name: "Remove server" });
  expect(button.getAttribute("aria-disabled")).toBe("true");
  expect(screen.getByText("Stop Survival to remove it")).not.toBeNull();
  fireEvent.click(button);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("a server is not removed during a backup", async () => {
  await open("creative");
  const creative = useStore.getState().servers.find((s) => s.id === "creative")!;
  act(() => applyEvent({ type: "server", server: { ...creative, backingUp: true } }));
  await screen.findByText(`${creative.name} cannot be removed during a backup`);
  expect(screen.getByRole("button", { name: "Remove server" }).getAttribute("aria-disabled")).toBe("true");
});

test("a lower number says how many backups go, and a wrong one is not sent", async () => {
  const save = vi.spyOn(api, "saveSettings");
  await open("survival");
  const keep = screen.getByLabelText<HTMLInputElement>("Keep the newest backups");
  const type = (value: string) => {
    fireEvent.change(keep, { target: { value } });
    fireEvent.blur(keep);
  };
  const gone = () => screen.queryByText(/next successful backup deletes/)?.textContent;
  expect([keep.value, gone()]).toEqual(["10", undefined]);
  type("5");
  expect(gone()).toBe("The next successful backup deletes the 3 oldest backups you have now.");
  type("101");
  press("Save");
  await vi.waitFor(() => expect(document.activeElement).toBe(keep));
  expect(keep.getAttribute("aria-invalid")).toBe("true");
  expect(save).not.toHaveBeenCalled();
  type("5");
  press("Save");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(save.mock.calls).toEqual([["survival", { backups: { keep: 5 } }]]);
  expect(useStore.getState().servers[0].backups).toHaveLength(7);
});

test("a countdown time that is taken out and put back is no change, and only what changed is sent", async () => {
  const save = vi.spyOn(api, "saveSettings");
  await open("survival", "settings/countdown");
  const bar = () => screen.queryByRole("button", { name: "Save" });
  press("Remove 15 minutes");
  expect(bar()).not.toBeNull();
  press("Add a time");
  fireEvent.click(screen.getByRole("menuitem", { name: "15 minutes" }));
  expect(bar()).toBeNull();
  press("Remove 15 minutes");
  fireEvent.change(screen.getByLabelText("At the start"), { target: { value: " Heads up: {action} " } });
  press("Save");
  await vi.waitFor(() => expect(bar()).toBeNull());
  expect(save.mock.calls).toEqual([["survival", { announce: { steps: [1800, 60, 10, 3, 2, 1], start: "Heads up: {action}" } }]]);
});

test("the whitelist page is saved with everything else, and its texts back as they were are no change", async () => {
  const save = vi.spyOn(api, "saveSettings");
  await open("survival", "settings/pages");
  fireEvent.click(screen.getByRole("button", { name: /^Whitelist page/ }));
  const page = within(screen.getByRole("region", { name: /^Whitelist page/ }));
  const heading = page.getByLabelText<HTMLInputElement>("Heading");
  const type = (value: string) => fireEvent.change(heading, { target: { value } });
  const bar = () => screen.queryByRole("button", { name: "Save" });
  type("Hi");
  expect(bar()).not.toBeNull();
  type("");
  expect(bar()).toBeNull();
  type("Hi");
  fireEvent.click(page.getByRole("radio", { name: "Centred" }));
  press("Save");
  await vi.waitFor(() => expect(bar()).toBeNull());
  expect(save.mock.calls).toMatchObject([["survival", { join: { look: { form: "center" }, texts: { en: { heading: "Hi" } } } }]]);
  expect(heading.value).toBe("Hi");
});

test("the fold of the whitelist page says who gets there, for each mix of the two ways in", async () => {
  await open("survival", "settings/pages");
  const note = () => screen.getByRole("button", { name: /^Whitelist page/ }).querySelector(".meta")!.textContent;
  await vi.waitFor(() => expect(note()).toBe("What a player sees after /whitelist in Discord or with an invite link"));
  await act(async () => dev!.bot("none"));
  await vi.waitFor(() => expect(note()).toBe("What a player sees when they open an invite link"));
  fireEvent.click(screen.getByRole("button", { name: /^Whitelist page/ }));
  fireEvent.click(screen.getByRole("switch", { name: "Invite links" }));
  // Not saved yet.
  expect(note()).toBe("What a player sees when they open an invite link");
  press("Save");
  await vi.waitFor(() => expect(note()).toBe("Not used right now. Turn on invite links here, or set up a Discord bot on the General tab (main owner only)"));
  expect(dev!.servers()[0].links).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^Status page/ }));
  screen.getByText("Without a Discord bot, only the button to your Discord shows. Set one up on the General tab (main owner only).");
  await act(async () => dev!.bot("alone"));
  await vi.waitFor(() => expect(note()).toBe("Not used right now. Turn on invite links here, or /whitelist on this server's Discord page"));
  await act(async () => dev!.bot("online"));
  await vi.waitFor(() => expect(note()).toBe("What a player sees after /whitelist in Discord"));
});

test("without a public address the pages tab sends nobody to the /whitelist switch, on or off", async () => {
  dev!.reset();
  await open("survival", "settings/pages");
  const note = () => screen.getByRole("button", { name: /^Whitelist page/ }).querySelector(".meta")!.textContent;
  await vi.waitFor(() => expect(note()).toBe("What a player sees after /whitelist in Discord or with an invite link"));
  fireEvent.click(screen.getByRole("button", { name: /^Status page/ }));
  await act(async () => dev!.botAddress());
  await vi.waitFor(() => expect(note()).toBe("What a player sees when they open an invite link"));
  screen.getByText("Specula has no public address, so there is no /whitelist and only the button to your Discord shows.");
  fireEvent.click(screen.getByRole("button", { name: /^Whitelist page/ }));
  fireEvent.click(screen.getByRole("switch", { name: "Invite links" }));
  press("Save");
  await vi.waitFor(() => expect(note()).toBe("Not used right now. Turn on invite links here"));
  await act(() => api.saveSettings("survival", { discord: { whitelist: false } }));
  expect(note()).toBe("Not used right now. Turn on invite links here");
  await act(async () => dev!.botAddress());
  await vi.waitFor(() => expect(note()).toBe("Not used right now. Turn on invite links here, or /whitelist on this server's Discord page"));
  // Later tests share this sample.
  dev!.reset();
});

test("the status page is saved the same way, and a wrong invite unfolds it, each time", async () => {
  const save = vi.spyOn(api, "saveSettings");
  const { path } = await open("survival", "settings/pages");
  const fold = () => screen.getByRole("button", { name: /^Status page/ });
  expect(fold().getAttribute("aria-expanded")).toBe("false");
  // An upload that failed further up is not what stops the save.
  vi.spyOn(api, "uploadBackground").mockRejectedValue(new Error("no"));
  fireEvent.click(screen.getByRole("button", { name: /^Whitelist page/ }));
  fireEvent.change(screen.getByRole("region", { name: /^Whitelist page/ }).querySelector("input[type=file]")!, { target: { files: [new File(["x"], "sky.png", { type: "image/png" })] } });
  await screen.findByText("This file did not work. Try another one.");
  fireEvent.click(fold());
  const page = within(screen.getByRole("region", { name: /^Status page/ }));
  fireEvent.click(page.getByRole("switch", { name: "How to join" }));
  const invite = page.getByLabelText<HTMLInputElement>("Invite to your Discord");
  fireEvent.change(invite, { target: { value: "https://example.org" } });
  expect(page.queryByText("Enter a link like https://discord.gg/abc")).toBeNull();
  fireEvent.click(fold());
  fireEvent.click(tab(/^General/));
  for (let round = 0; round < 2; round++) {
    press("Save");
    await vi.waitFor(() => expect(document.activeElement).toBe(invite));
    expect([path(), fold().getAttribute("aria-expanded")]).toEqual(["/servers/survival/settings/pages", "true"]);
    page.getByText("Enter a link like https://discord.gg/abc");
    fireEvent.click(fold());
  }
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(invite, { target: { value: " https://discord.gg/abc " } });
  press("Save");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(save.mock.calls).toMatchObject([["survival", { status: { discord: "https://discord.gg/abc", parts: { join: true } } }]]);
  expect(Object.keys(save.mock.calls[0][1])).toEqual(["status"]);
}, 60_000);

test("opening a public page with changes asks first", async () => {
  const { path } = await open("survival", "settings/pages");
  fireEvent.click(screen.getByRole("button", { name: /^Status page/ }));
  fireEvent.click(screen.getByRole("switch", { name: "Who is playing" }));
  fireEvent.click(screen.getByRole("link", { name: "Open" }));
  await vi.waitFor(() => expect(question()).not.toBeNull());
  press("Leave");
  await vi.waitFor(() => expect(path()).toBe("/status/survival"));
});

test("the status page tells what the server list shows, and the Minecraft tab goes by the version in the draft", async () => {
  const LISTED = "Show who is playing in the server list";
  const listed = () => {
    const names = within(screen.getByRole("region", { name: /^Status page/ })).getByRole("switch", { name: "Who is playing" });
    if (names.getAttribute("aria-checked") === "true") fireEvent.click(names);
    return document.body.textContent!.match(/server list (still shows the names|always shows the names in this version|can still show the names until the next restart)/)?.[1];
  };
  const toMinecraft = async () => {
    fireEvent.click(tab(/^Minecraft/));
    return screen.findByRole("switch", { name: LISTED });
  };
  const toPages = async () => {
    fireEvent.click(tab(/^Pages/));
    const fold = await screen.findByRole("button", { name: /^Status page/ });
    if (fold.getAttribute("aria-expanded") === "false") fireEvent.click(fold);
  };
  await open("survival", "settings/pages");
  await toPages();
  expect(listed()).toBeUndefined();
  fireEvent.click(await toMinecraft());
  await toPages();
  expect(listed()).toBe("still shows the names");
  press("Save");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  // Off only in the draft: the list still shows them.
  fireEvent.click(await toMinecraft());
  await toPages();
  expect(listed()).toBe("still shows the names");
  press("Save");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull());
  expect(listed()).toBeUndefined();
  cleanup();

  await api.addServer({ name: "Old", type: "Forge", version: "1.16.5", memory: 2 });
  await open("old", "settings/pages");
  await toPages();
  expect(listed()).toBe("always shows the names in this version");
  expect(screen.queryByRole("switch", { name: LISTED })).toBeNull();
  fireEvent.click(tab(/^General/));
  fireEvent.click(await screen.findByRole("combobox", { name: "Minecraft version" }));
  fireEvent.click(await screen.findByRole("option", { name: /^1\.21\.8/ }));
  expect((await toMinecraft()).getAttribute("aria-checked")).toBe("false");
}, 60_000);

test("names that are switched off can still be in the server list until the restart", async () => {
  const hint = () => document.body.textContent!.match(/server list can still show the names until the next restart/)?.[0];
  const now = () => useStore.getState().servers.find(({ id }) => id === "survival")!;
  await api.saveSettings("survival", { game: { showPlayers: true } });
  await api.restart("survival");
  await open("survival", "settings/pages");
  await vi.waitFor(() => expect(now()).toMatchObject({ state: "online", restartNeeded: false }), 20_000);
  fireEvent.click(await screen.findByRole("button", { name: /^Status page/ }));
  const names = await screen.findByRole("switch", { name: "Who is playing" });
  if (names.getAttribute("aria-checked") === "true") fireEvent.click(names);
  await act(() => api.saveSettings("survival", { game: { showPlayers: false } }));
  await vi.waitFor(() => expect(hint()).toBeDefined());
  expect(now().restartNeeded).toBe(true);
  act(() => applyEvent({ type: "server", server: { ...now(), state: "crashed" } }));
  expect(hint()).toBeUndefined();
  act(() => applyEvent({ type: "server", server: { ...now(), state: "online", restartNeeded: false } }));
  expect(hint()).toBeUndefined();
}, 60_000);

test("the wait after a decline is saved with the whitelist page and kept after a reload, a wrong one is marked and not sent", async () => {
  const save = vi.spyOn(api, "saveSettings");
  const fold = async () => {
    await open("survival", "settings/pages");
    fireEvent.click(screen.getByRole("button", { name: /^Whitelist page/ }));
    return screen.getByRole<HTMLInputElement>("spinbutton", { name: "Wait after a decline" });
  };
  const wait = await fold();
  const type = (value: string) => {
    wait.focus();
    fireEvent.change(wait, { target: { value } });
    fireEvent.blur(wait);
  };
  const bar = () => screen.queryByRole("button", { name: "Save" });
  expect(wait.value).toBe("1");
  for (const [typed, shown] of [["169", "169"], ["-1", "-1"], ["1.5", ""], ["abc", ""], ["", ""]]) {
    type("5");
    type(typed);
    expect([typed, wait.value, wait.getAttribute("aria-invalid")]).toEqual([typed, shown, "true"]);
    screen.getByText("A whole number from 0 to 168");
    press("Save");
    press("Discard");
    expect([typed, wait.value, bar()]).toEqual([typed, "1", null]);
  }
  expect(save).not.toHaveBeenCalled();

  for (const hours of [0, 168, 1]) {
    type(String(hours));
    press("Save");
    await vi.waitFor(() => expect(bar()).toBeNull());
    expect(save.mock.lastCall).toEqual(["survival", { join: { waitHours: hours } }]);
  }
  type("24");
  press("Save");
  await vi.waitFor(() => expect(bar()).toBeNull());
  cleanup();
  const again = await fold();
  expect(again.value).toBe("24");
  await act(async () => void (await api.saveSettings("survival", { join: { ...(await api.settings("survival")).join, waitHours: 1 } })));
});
