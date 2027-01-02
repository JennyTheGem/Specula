import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev, TooOldError, type Server } from "../api";
import App from "../App";
import i18n from "../i18n";
import { applyEvent, useStore } from "../store";
import { toast } from "./beyond/primitives/toast";
import { getToasts } from "./beyond/primitives/toast/toastQueue";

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
  vi.useRealTimers();
  dev!.setAnswers({ fail: false, slow: false });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (page: string, as = JSON.stringify({ name: "admin", admin: true, typedAt: Date.now() })) => {
  localStorage.setItem("specula-sample-session", as);
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [page] })} useTransitions={false} />);
};
const button = (name: string | RegExp) => screen.findByRole("button", { name });
const power = (name: string) => screen.findByRole("switch", { name: `Run ${name}` });
const isBusy = (element: Element) => element.getAttribute("aria-busy") === "true";
const isOff = (element: Element) => element.getAttribute("aria-disabled") === "true";
const said = () => getToasts().map(({ message }) => message);
const later = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const real = (id: string) => useStore.getState().real.find((s) => s.id === id)!;
const tell = (id: string, patch: Partial<Server>) => act(() => applyEvent({ type: "server", server: { ...real(id), ...patch } }));

test.each(["/servers/survival", "/servers/survival/players"])("on %s nobody is said to be offline while that is not known", async (page) => {
  open(page);
  const pane = within((await screen.findByRole("heading", { name: "Playing now" })).closest("section")!);
  for (const state of ["starting", "online"] as const) {
    tell("survival", { state, online: [], onlineKnown: false });
    pane.getByText("It is not known yet who is playing.");
    expect([pane.queryByText(/of 20 players/), pane.queryByText("Nobody is online")]).toEqual([null, null]);
  }
  tell("survival", { state: "online", online: [], onlineKnown: true });
  pane.getByText("0 of 20 players");
  pane.getByText("Nobody is online");
});

test("the server list says since when it runs while nobody knows who plays", async () => {
  open("/servers");
  await power("Survival");
  const row = () => screen.getByRole("switch", { name: "Run Survival" }).closest("li")!.textContent;
  tell("survival", { online: [], onlineKnown: false });
  expect(row()).toMatch(/Started/);
  expect(row()).not.toMatch(/players/);
  tell("survival", { online: [], onlineKnown: true });
  expect(row()).toMatch(/0 of 20 players/);
});

/** The page gets every server once. After that only tell changes one: the sample's own news, every 2.5 seconds, would undo it. */
function onlyTell() {
  const { connect } = api;
  vi.spyOn(api, "connect").mockImplementation((onEvent) => {
    connect(onEvent)();
    return () => {};
  });
}

/** Answers a call by hand: with what the sample does, or with a failure. */
function hold(key: "setRestartAfterCrash" | "saveCommand" | "removeCommand" | "start" | "restart" | "createBackup" | "deleteBackup" | "backupLink" | "endMaintenance" | "startMaintenance" | "maintenance" | "plan" | "cancelPlan" | "announce" | "command" | "setupInfo" | "addServer" | "removeServer" | "settings" | "saveSettings") {
  const work = api[key] as (...args: unknown[]) => Promise<unknown>;
  const waiting: { yes: () => Promise<void>; no: () => Promise<void>; quiet: () => Promise<void> }[] = [];
  const spy = vi.spyOn(api as Record<typeof key, typeof work>, key).mockImplementation(
    (...args) =>
      new Promise((resolve, reject) =>
        waiting.push({
          yes: () => act(async () => resolve(await work(...args))),
          no: () => act(async () => reject(new Error("no"))),
          quiet: () => act(async () => resolve(undefined)),
        }),
      ),
  );
  return { calls: spy.mock.calls, waiting };
}

test("restart after a crash switches at once, and back when it was not saved", async () => {
  open("/servers/survival");
  const { waiting } = hold("setRestartAfterCrash");
  const crash = await screen.findByRole("switch", { name: "Restart after a crash" });
  const before = crash.getAttribute("aria-checked");
  fireEvent.click(crash);
  expect(crash.getAttribute("aria-checked")).not.toBe(before);
  expect(isBusy(crash)).toBe(false);
  await waiting[0].no();
  expect(crash.getAttribute("aria-checked")).toBe(before);
  expect(said()).toEqual(['"Restart after a crash" was not changed']);
  act(() => getToasts()[0].action!());
  await waiting[1].yes();
  expect(real("survival").restartAfterCrash).toBe(before !== "true");
});

test("what went wrong with the last start or stop stays on the page, with the way out only for who can take it", async () => {
  open("/servers/survival");
  await power("Survival");
  const alert = () => screen.queryAllByRole("alert").flatMap(({ textContent }) => textContent || []);
  expect(alert()).toEqual([]);
  tell("survival", { state: "offline", trouble: "noPort" });
  expect(alert()).toEqual([expect.stringContaining("SERVER_PORTS")]);
  tell("survival", { state: "offline", trouble: "unclean" });
  expect(alert()).toEqual([expect.stringContaining("the last minutes may be missing")]);
  tell("survival", { state: "online", trouble: "outOfMemory" });
  expect(alert()).toEqual(["Survival used all of its memory, so the system ended it. It needs a higher memory limit."]);
  tell("survival", { state: "starting", trouble: null });
  expect(alert()).toEqual([]);
  cleanup();
  useStore.setState({ session: null, servers: [], real: [], loaded: false });
  open("/servers/survival", "jonas");
  await screen.findByRole("heading", { level: 1, name: "Survival" });
  tell("survival", { state: "offline", trouble: "noPort" });
  expect(alert()).toEqual(["Survival did not start"]);
  tell("survival", { state: "crashed", trouble: "outOfMemory" });
  expect(alert()).toEqual([expect.stringContaining("used all of its memory"), "Survival stays down until an owner or an admin starts it."]);
});

test("one that hangs while it starts can be stopped from the dashboard and the menu, while the start still waits", async () => {
  onlyTell();
  open("/servers/survival");
  const survival = await power("Survival");
  tell("survival", { state: "offline", online: [] });
  const { waiting } = hold("start");
  const stop = vi.spyOn(api, "stop").mockImplementation(() => new Promise(() => {}));
  fireEvent.click(survival);
  expect(isOff(await button("Restart"))).toBe(true);
  tell("survival", { state: "starting" });
  const early = await button("Stop");
  early.focus();
  fireEvent.contextMenu(within(screen.getByRole("navigation")).getByRole("link", { name: /Survival/ }));
  expect((await screen.findAllByRole("menuitem")).flatMap((row) => (/^(Stop|Restart|Remove)/.test(row.textContent!) && !isOff(row) ? [row.textContent] : []))).toEqual(["Stop"]);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  fireEvent.click(early);
  fireEvent.click(early);
  expect([stop.mock.calls, isBusy(early), isBusy(survival)]).toEqual([[["survival"]], true, true]);
  await waiting[0].quiet();
  tell("survival", { state: "stopping" });
  // The same button, so the focus is where it was.
  expect([screen.getByRole("button", { name: "Restart" }) === early, said()]).toEqual([true, []]);
});

test("without a measured number a running server keeps its meters, and they say so", async () => {
  open("/servers/survival");
  await power("Survival");
  const read = () => ["Memory", "CPU"].map((name) => screen.getByRole("meter", { name }).getAttribute("aria-valuetext"));
  expect(read()).not.toContain("Not measured");
  tell("survival", { memory: { used: 0, limit: 2, saved: 2 }, cpu: 0 });
  expect(read()).toEqual(["Not measured", "Not measured"]);
});

test("a server that is busy with something else says so", async () => {
  open("/servers/survival");
  vi.spyOn(api, "start").mockRejectedValue(new ApiError("busy"));
  const survival = await power("Survival");
  tell("survival", { state: "offline" });
  fireEvent.click(survival);
  await waitFor(() => expect(said()).toEqual(["Something else is happening to Survival right now. Try again in a moment."]));
});

const saved = () => within(screen.getByRole("group", { name: "Saved commands" }));
async function save(name: string, command: string) {
  fireEvent.click(await button("Edit saved commands"));
  fireEvent.click(await button("Add command"));
  const form = within(await screen.findByRole("dialog", { name: "Save a command" }));
  fireEvent.change(form.getByLabelText("Name on the button"), { target: { value: name } });
  fireEvent.change(form.getByLabelText("Command"), { target: { value: command } });
  fireEvent.click(form.getByRole("button", { name: "Save" }));
}

test("a saved command is there at once: it runs, but is changed only once it has an id, and keeps the focus then", async () => {
  open("/servers/survival/console");
  await button("Who is on");
  const { waiting } = hold("saveCommand");
  const sent = hold("command");
  await save("Noon", "/time set noon");
  const list = within(await screen.findByRole("dialog", { name: "Saved commands" }));
  const [edit, remove] = list.getAllByRole("button", { name: "Noon is being saved" });
  expect([isOff(edit), isOff(remove)]).toEqual([true, true]);
  fireEvent.click(list.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  const noon = saved().getByRole("button", { name: "Noon" });
  noon.focus();
  fireEvent.click(noon);
  expect(sent.calls).toEqual([["survival", "time set noon"]]);
  expect(isBusy(noon)).toBe(true);
  expect(said()).toEqual([]);
  await waiting[0].yes();
  expect(real("survival").commands.at(-1)).toMatchObject({ name: "Noon", command: "time set noon" });
  expect(saved().getByRole("button", { name: "Noon" })).toBe(noon);
  expect(document.activeElement).toBe(noon);
  // The command it sent before is still on its way.
  expect(isBusy(noon)).toBe(true);
  await sent.waiting[0].quiet();
  expect(isBusy(noon)).toBe(false);
  expect(said()).toEqual(["Noon is saved"]);
});

test("a command that was not saved leaves again, and its focus goes to the command line", async () => {
  open("/servers/survival/console");
  await button("Who is on");
  const { waiting } = hold("saveCommand");
  await save("Noon", "/time set noon");
  fireEvent.click(await button("Done"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  saved().getByRole("button", { name: "Noon" }).focus();
  await waiting[0].no();
  expect(saved().queryByRole("button", { name: "Noon" })).toBeNull();
  expect(said()).toEqual(["Noon was not saved"]);
  expect(document.activeElement).toBe(screen.getByLabelText("Command"));
});

test("someone else takes the name meanwhile: it does not say that mine is saved", async () => {
  open("/servers/survival/console");
  await button("Who is on");
  const { waiting } = hold("saveCommand");
  await save("Noon", "/time set noon");
  tell("survival", { commands: [...real("survival").commands, { id: "other", name: "noon", command: "say noon" }] });
  await waiting[0].no();
  expect(said()).toEqual(["Noon was not saved"]);
});

test("a removed command leaves at once, and comes back in its place when that failed", async () => {
  open("/servers/survival/console");
  await button("Who is on");
  const names = () => useStore.getState().servers.find((s) => s.id === "survival")!.commands.map(({ name }) => name);
  const before = names();
  const { waiting } = hold("removeCommand");
  fireEvent.click(await button("Edit saved commands"));
  fireEvent.click(await button(`Remove ${before[0]}`));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(names()).toEqual(before.slice(1)));
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Add command"));
  await waiting[0].no();
  expect(names()).toEqual(before);
  expect(said()).toEqual([`${before[0]} was not removed`]);
});

test("start: the switch spins at once, a second press sends nothing, and it moves only once the server changed", async () => {
  open("/servers/creative");
  const { calls, waiting } = hold("start");
  const toggle = await power("Creative");
  fireEvent.click(toggle);
  fireEvent.click(toggle);
  expect([isBusy(toggle), toggle.getAttribute("aria-checked"), calls.length]).toEqual([true, "false", 1]);
  await waiting[0].no();
  expect([isBusy(toggle), toggle.getAttribute("aria-checked")]).toEqual([false, "false"]);
  expect(said()).toEqual(["Creative did not start"]);
});

test("a start with a version older than the world says why it did not work", async () => {
  open("/servers/creative");
  const toggle = await power("Creative");
  vi.spyOn(api, "start").mockRejectedValue(new TooOldError());
  await act(async () => void fireEvent.click(toggle));
  expect(said()).toEqual(["Creative did not start: its version is older than its world. Pick a newer one in the settings."]);
});

test("restart: its own button spins at once, the switch only when it takes a while", async () => {
  open("/servers/survival");
  const toggle = await power("Survival");
  // In the sample itself, or its next news would undo it.
  act(() => {
    while (real("survival").online.length) dev!.triggers.leave.run(real("survival"));
    dev!.triggers.restartNeeded.run(real("survival"));
  });
  const { calls, waiting } = hold("restart");
  const [first, second] = screen.getAllByRole("button", { name: "Restart" });
  // Held back, so that a slow machine cannot bring the late loading look early.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  fireEvent.click(first);
  fireEvent.click(second);
  await act(() => vi.advanceTimersByTimeAsync(149));
  expect([isBusy(first), isBusy(second), isBusy(toggle)]).toEqual([true, true, false]);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect([isBusy(toggle), calls.length]).toEqual([true, 1]);
  vi.useRealTimers();
  await waiting[0].quiet();
  expect([isBusy(first), isBusy(second), isBusy(toggle)]).toEqual([false, false, false]);
});

test("back up: its button spins until the server says that it is backed up", async () => {
  open("/servers/modded");
  const create = await button("Back up now");
  const { calls, waiting } = hold("createBackup");
  fireEvent.click(create);
  fireEvent.click(create);
  expect([isBusy(create), calls.length]).toEqual([true, 1]);
  tell("modded", { backingUp: true });
  expect([isBusy(create), isOff(create)]).toEqual([false, true]);
  tell("modded", { backingUp: false });
  await waiting[0].no();
  expect(said()).toEqual(["The backup failed"]);
});

test("delete and download a backup: the pressed button spins, the other one waits, the row stays until it is gone", async () => {
  open("/servers/survival");
  const [remove] = await screen.findAllByRole("button", { name: /^Delete the backup from/ });
  const [download] = screen.getAllByRole("button", { name: /^Download the backup from/ });
  const link = hold("backupLink");
  fireEvent.click(download);
  await later(200);
  expect([isBusy(download), isOff(remove)]).toEqual([true, true]);
  await link.waiting[0].no();
  expect(said()).toEqual(["The download did not start. Try again."]);

  const count = real("survival").backups.length;
  const { waiting } = hold("deleteBackup");
  const ask = async () => {
    fireEvent.click(remove);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(isBusy(remove)).toBe(true));
  };
  await ask();
  await later(200);
  expect([isOff(download), remove.isConnected]).toEqual([true, true]);
  await waiting[0].no();
  expect([isBusy(remove), isOff(download), said().includes("The backup was not deleted")]).toEqual([false, false, true]);
  await ask();
  await waiting[1].yes();
  expect([remove.isConnected, real("survival").backups.length]).toEqual([false, count - 1]);
  expect(said()).toContain("Backup deleted");
});

test("a backup deleted elsewhere takes the focus to the title, also while it is downloaded or its menu is open", async () => {
  onlyTell();
  open("/servers/survival");
  const title = await screen.findByRole("heading", { name: "Backups" });
  const gone = () => tell("survival", { backups: real("survival").backups.slice(1) });
  const first = () => screen.getAllByRole("button", { name: /^Download the backup from/ })[0];
  first().focus();
  gone();
  await waitFor(() => expect(document.activeElement).toBe(title));
  const link = hold("backupLink");
  first().focus();
  fireEvent.click(first());
  gone();
  await link.waiting[0].no();
  await waitFor(() => expect(document.activeElement).toBe(title));
  first().focus();
  fireEvent.contextMenu(first());
  await waitFor(() => expect(screen.getByRole("menu").contains(document.activeElement)).toBe(true));
  gone();
  await waitFor(() => expect(document.activeElement).toBe(title));
  // Nobody's focus was in the list: it stays where it is.
  title.blur();
  gone();
  await later(50);
  expect(document.activeElement).toBe(document.body);
});

test("maintenance: off spins on the switch, and so does the undo", async () => {
  dev!.triggers.maintenance.run(dev!.servers().find((s) => s.id === "survival")!);
  open("/servers/survival");
  const end = hold("endMaintenance");
  const toggle = await screen.findByRole("switch", { name: "Maintenance" });
  fireEvent.click(toggle);
  fireEvent.click(toggle);
  expect([isBusy(toggle), toggle.getAttribute("aria-checked"), end.calls.length]).toEqual([true, "true", 1]);
  await end.waiting[0].no();
  expect([isBusy(toggle), said()]).toEqual([false, ["Could not turn off maintenance"]]);
  fireEvent.click(toggle);
  await end.waiting[1].yes();
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  const begin = hold("startMaintenance");
  act(() => getToasts().find(({ actionLabel }) => actionLabel === "Undo")!.action!());
  expect(isBusy(toggle)).toBe(true);
  await begin.waiting[0].yes();
  expect([isBusy(toggle), toggle.getAttribute("aria-checked")]).toEqual([false, "true"]);
});

test("the maintenance form: loads, tries again, stays open with what was typed when it fails", async () => {
  open("/servers/survival");
  const ask = hold("maintenance");
  fireEvent.click(await screen.findByRole("switch", { name: "Maintenance" }));
  const dialog = within(await screen.findByRole("dialog"));
  dialog.getByRole("status", { name: "Loading who can join" });
  expect(isOff(dialog.getByRole("button", { name: "Turn on" }))).toBe(true);
  await ask.waiting[0].no();
  const again = dialog.getByRole("button", { name: "Try again" });
  again.focus();
  fireEvent.click(again);
  expect(isBusy(again)).toBe(true);
  await ask.waiting[1].yes();
  const message = dialog.getByLabelText<HTMLInputElement>(/What kicked players read/);
  expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);

  fireEvent.change(message, { target: { value: "Back at 8" } });
  const { calls, waiting } = hold("startMaintenance");
  const begin = dialog.getByRole("button", { name: "Turn on" });
  fireEvent.click(begin);
  fireEvent.click(begin);
  expect([isBusy(begin), calls.length, dialog.getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled]).toEqual([true, 1, true]);
  fireEvent.keyDown(message, { key: "Escape" });
  await waiting[0].no();
  expect([isBusy(begin), message.value]).toEqual([false, "Back at 8"]);
  fireEvent.click(begin);
  await waiting[1].yes();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(said()).toContain("Survival is under maintenance");
});

test("a countdown: the preview tries again, the form waits for the answer, and Cancel spins", async () => {
  open("/servers/survival");
  await power("Survival");
  const announce = hold("announce");
  const plan = hold("plan");
  fireEvent.click(screen.getByRole("button", { name: "Restart" }));
  const dialog = within(await screen.findByRole("dialog"));
  dialog.getByRole("status", { name: "Loading the preview" });
  await announce.waiting[0].no();
  dialog.getByText("The preview could not be loaded.");
  fireEvent.click(dialog.getByRole("button", { name: "Try again" }));
  await announce.waiting[1].yes();
  dialog.getByText("[Server] 3, 2, 1");
  const begin = dialog.getByRole("button", { name: "Start countdown" });
  fireEvent.click(begin);
  fireEvent.click(begin);
  expect([isBusy(begin), plan.calls.length]).toEqual([true, 1]);
  await plan.waiting[0].no();
  expect([isBusy(begin), screen.queryByRole("dialog") !== null]).toEqual([false, true]);
  fireEvent.click(begin);
  await plan.waiting[1].yes();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  const { calls, waiting } = hold("cancelPlan");
  const cancel = await button("Cancel countdown");
  fireEvent.click(cancel);
  fireEvent.click(cancel);
  expect([isBusy(cancel), calls.length]).toEqual([true, 1]);
  await waiting[0].no();
  expect(isBusy(cancel)).toBe(false);
  act(() => dev!.triggers.countdownCancel.run(real("survival")));
});

test("the command line: one at a time, typing goes on, and a failed one comes back", async () => {
  open("/servers/survival/console");
  const line = await screen.findByLabelText<HTMLInputElement>("Command");
  const type = (value: string) => fireEvent.change(line, { target: { value } });
  const { calls, waiting } = hold("command");
  const send = screen.getByRole("button", { name: "Send" });
  type("list");
  fireEvent.submit(line);
  expect([isBusy(send), isOff(send), line.value]).toEqual([true, false, ""]);
  type("say hi");
  fireEvent.submit(line);
  expect([calls.length, line.value]).toEqual([1, "say hi"]);
  await waiting[0].no();
  // Something new was typed: that stays.
  expect([isBusy(send), line.value, said()]).toEqual([false, "say hi", ["The command was not sent"]]);
  fireEvent.submit(line);
  await waiting[1].no();
  expect(line.value).toBe("say hi");
});

test("add a server: the form opens at once, tries again, and stays open when it fails", async () => {
  open("/servers");
  const host = hold("setupInfo");
  fireEvent.click(await button("Add server"));
  const dialog = within(await screen.findByRole("dialog", { name: "Add a server" }));
  expect(isOff(dialog.getByRole("button", { name: "Add server" }))).toBe(true);
  await host.waiting[0].no();
  fireEvent.click(dialog.getByRole("button", { name: "Try again" }));
  await host.waiting[1].yes();
  const name = dialog.getByLabelText<HTMLInputElement>("Name");
  expect(document.activeElement).toBe(name);
  fireEvent.change(name, { target: { value: "Skyblock" } });
  const { calls, waiting } = hold("addServer");
  const add = dialog.getByRole("button", { name: "Add server" });
  fireEvent.click(add);
  fireEvent.click(add);
  expect([isBusy(add), calls.length]).toEqual([true, 1]);
  await waiting[0].no();
  expect([isBusy(add), name.value]).toEqual([false, "Skyblock"]);
  fireEvent.click(add);
  await waiting[1].yes();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect((await screen.findAllByRole("link", { name: /Skyblock/ })).length).toBeGreaterThan(0);
});

test("remove a server: the trash spins, the row stays until it is gone", async () => {
  open("/servers");
  const { waiting } = hold("removeServer");
  const trash = await button("Remove Modded");
  const ask = async () => {
    fireEvent.click(trash);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove server" }));
    await waitFor(() => expect(isBusy(trash)).toBe(true));
  };
  await ask();
  await waiting[0].no();
  expect([isBusy(trash), trash.isConnected]).toEqual([false, true]);
  await ask();
  await waiting[1].yes();
  expect(trash.isConnected).toBe(false);
});

test("the server list says when no live data comes, and connects again", async () => {
  dev!.setAnswers({ fail: true });
  open("/servers");
  const again = await button("Try again");
  expect(screen.queryByText("No servers yet")).toBeNull();
  dev!.setAnswers({ fail: false });
  fireEvent.click(again);
  await screen.findAllByRole("link", { name: /Survival/ });
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test.each([
  ["admin", "/servers/survival", ["Playing now", "Whitelist", "Backups", "Console", "World map"]],
  ["mira", "/servers/survival", ["Playing now", "Whitelist", "World map"]],
  ["jonas", "/servers/survival", ["Playing now", "Wants to join", "World map"]],
  ["admin", "/servers/survival/console", ["Console"]],
  ["admin", "/servers/survival/settings", ["Server settings", ""]],
  ["admin", "/servers", ["Servers"]],
])("while %s waits for %s, only the panes of that role hold their place", async (as, page, titles) => {
  vi.spyOn(api, "connect").mockReturnValue(() => {});
  open(page, as);
  await screen.findByRole("status", { name: /^Loading (servers|the server's settings)$/ });
  const main = document.querySelector("main")!;
  const found = [...main.querySelectorAll("h1, h2")].map((title) => title.textContent);
  expect(found.filter((title, i) => title || page.endsWith("settings") || i > 0)).toEqual(titles);
});

test("the settings of a server: failed, tried again, and a save that fails keeps the draft", async () => {
  const load = hold("settings");
  open("/servers/survival/settings");
  await waitFor(() => expect(load.waiting.length).toBe(1));
  screen.getByRole("status", { name: "Loading the server's settings" });
  await load.waiting[0].no();
  fireEvent.click(await button("Try again"));
  await load.waiting[1].yes();
  const name = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  fireEvent.change(name, { target: { value: "Survival 2" } });
  const { calls, waiting } = hold("saveSettings");
  const press = screen.getByRole("button", { name: "Save" });
  fireEvent.click(press);
  fireEvent.click(press);
  expect([isBusy(press), calls.length]).toEqual([true, 1]);
  await waiting[0].no();
  expect([isBusy(press), name.value, said()]).toEqual([false, "Survival 2", ["The changes were not saved. Try again."]]);
});
