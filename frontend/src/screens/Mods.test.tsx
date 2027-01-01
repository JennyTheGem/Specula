import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev, type Server } from "../api";
import App from "../App";
import { toast } from "../components/beyond/primitives/toast";
import { getToasts } from "../components/beyond/primitives/toast/toastQueue";
import i18n from "../i18n";
import { applyEvent, useStore } from "../store";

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
  dev!.setAnswers({ fail: false, slow: false });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const MOD = "blueprint-table-4.0.1.jar";
const open = (page: string, name = "admin", typedAt = Date.now()) => {
  localStorage.setItem("specula-sample-session", name === "admin" ? JSON.stringify({ name, admin: true, typedAt }) : name);
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [page] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return router;
};
const toggle = (name = MOD) => screen.findByRole("switch", { name: `Use ${name}` });
const isOn = (element: Element) => element.getAttribute("aria-checked") === "true";
const said = () => getToasts().map(({ message }) => message);
const real = (id: string) => useStore.getState().real.find((s) => s.id === id)!;
const tell = (id: string, patch: Partial<Server>) => act(() => applyEvent({ type: "server", server: { ...real(id), ...patch } }));

test("the nav leads to the page of a server with mods, and Vanilla has none", async () => {
  const router = open("/servers/creative/mods");
  expect((await screen.findByRole("link", { name: "Mods" })).getAttribute("href")).toBe("/servers/creative/mods");
  await screen.findByRole("heading", { level: 1, name: "Mods" });
  tell("creative", { type: "Paper" as Server["type"] });
  await screen.findByRole("heading", { level: 1, name: "Plugins" });
  expect(screen.getByRole("link", { name: "Plugins" })).toBeTruthy();
  tell("creative", { type: "Vanilla", mods: null });
  await waitFor(() => expect(router.state.location.pathname).toBe("/servers/creative"));
  expect(screen.queryByRole("link", { name: /Mods|Plugins/ })).toBeNull();
});

test.each(["mira", "jonas"])("%s has neither the entry nor the page", async (name) => {
  const router = open("/servers/survival/mods", name);
  await screen.findByRole("heading", { level: 1, name: "Survival" });
  expect(router.state.location.pathname).toBe("/servers/survival");
  expect(screen.queryByRole("link", { name: "Mods" })).toBeNull();
});

test("a switch turns at once, and back when it was not saved", async () => {
  open("/servers/creative/mods");
  const one = await toggle();
  let fail = () => {};
  vi.spyOn(api, "switchMod").mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  fireEvent.click(one);
  expect(isOn(one)).toBe(false);
  await act(async () => fail());
  expect(isOn(one)).toBe(true);
  expect(said()).toEqual([`${MOD} was not switched off`]);
  await act(async () => getToasts()[0].action!());
  expect(isOn(one)).toBe(false);
  expect(real("creative").mods!.find(({ name }) => name === MOD)!.on).toBe(false);
});

test("deleting asks first, with the password when it is old", async () => {
  open("/servers/creative/mods", "admin", 0);
  const button = await screen.findByRole("button", { name: `Delete ${MOD}` });
  button.focus();
  fireEvent.click(button);
  const question = within(await screen.findByRole("alertdialog", { name: `Delete ${MOD}?` }));
  fireEvent.change(question.getByLabelText("Your password"), { target: { value: "right" } });
  fireEvent.click(question.getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.queryByText(MOD)).toBeNull());
  expect(said()).toEqual([`${MOD} is deleted`]);
  await waitFor(() => expect(document.activeElement?.tagName).toBe("H2"));
});

test("while the server runs nothing can be changed, and the page says why", async () => {
  open("/servers/creative/mods");
  const one = await toggle();
  one.focus();
  tell("creative", { state: "online" });
  const why = screen.getByText(/Creative is running\. Mods can only be changed while it is stopped/).closest('[role="status"]')!;
  expect(one).toHaveProperty("disabled", true);
  expect(one.getAttribute("aria-describedby")).toBe(why.id);
  expect(screen.getByRole("button", { name: `Delete ${MOD}` }).getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement?.textContent).toBe("Mods");
  fireEvent.click(screen.getByRole("button", { name: `Delete ${MOD}` }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  tell("creative", { state: "offline", backingUp: true });
  screen.getByText(/Creative is being backed up/);
  expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  tell("creative", { backingUp: false });
  expect(one).toHaveProperty("disabled", false);
});

test.each([
  ["en", "A backup of Creative is being restored. Mods can be changed once that is done."],
  ["de", "Von Creative wird gerade ein Backup wiederhergestellt. Mods kannst du danach wieder ändern."],
])("while a backup is restored nothing can be changed either (%s)", async (language, text) => {
  await i18n.changeLanguage(language);
  open("/servers/creative/mods");
  await screen.findByText(MOD);
  const one = document.querySelectorAll('.modRow [role="switch"]')[0];
  const [{ id, at }] = real("creative").backups;
  tell("creative", { restoring: { id, at } });
  const why = screen.getByText(text).closest('[role="status"]')!;
  expect(one).toHaveProperty("disabled", true);
  expect(one.getAttribute("aria-describedby")).toBe(why.id);
  expect(why.querySelector("button")).toBeNull();
  tell("creative", { restoring: null, restored: { of: at, worked: true } });
  expect(one).toHaveProperty("disabled", false);
});

test("a server that starts while the question is open keeps the file and says why", async () => {
  open("/servers/creative/mods");
  fireEvent.click(await screen.findByRole("button", { name: `Delete ${MOD}` }));
  const yes = await screen.findByRole("button", { name: "Delete" });
  act(() => dev!.triggers.online.run(real("creative")));
  await act(async () => fireEvent.click(yes));
  await waitFor(() => expect(said()).toEqual(["Creative is starting. Mods can only be changed while it is stopped."]));
  expect(screen.getByText(MOD)).toBeTruthy();
});

test("one that hangs while it starts can be stopped from here", async () => {
  open("/servers/creative/mods");
  await toggle();
  const stop = vi.spyOn(api, "stop").mockResolvedValue(undefined);
  tell("creative", { state: "starting" });
  fireEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(stop.mock.calls).toEqual([["creative"]]);
});

test("the search finds a file, and Specula's own has no switch", async () => {
  open("/servers/creative/mods");
  await toggle();
  screen.getByText("bluemap-5.9-fabric.jar");
  expect(screen.queryByRole("switch", { name: /bluemap/ })).toBeNull();
  fireEvent.change(screen.getByLabelText("Search in Mods"), { target: { value: "RAIN" } });
  expect(screen.getAllByRole("switch", { name: /^Use/ })).toHaveLength(1);
  fireEvent.change(screen.getByLabelText("Search in Mods"), { target: { value: "nothing" } });
  screen.getByText('No file matches "nothing"');
});

const jar = (name: string, size = 1000) => Object.defineProperty(new File(["x"], name), "size", { value: size });
/** Holds each upload until the test lets it go. */
function holdUploads() {
  const calls: { name: string; replace: boolean; signal: AbortSignal; onProgress: (share: number) => void; end: () => void; fail: () => void }[] = [];
  vi.spyOn(api, "uploadMod").mockImplementation((_, file, how) => new Promise((resolve, reject) => {
    how.signal.addEventListener("abort", () => reject(new Error("aborted")));
    calls.push({ name: file.name, ...how, end: () => resolve(), fail: () => reject(new Error("no")) });
  }));
  return calls;
}
const choose = async (...files: File[]) => {
  await toggle();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  await act(async () => void fireEvent.change(input, { target: { files } }));
};
const rows = () => [...document.querySelectorAll(".beyUploadList__row:not([data-leaving])")].map((row) => row.textContent);
const closing = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

test("what cannot go is left out with its reason, before anything is sent", async () => {
  const calls = holdUploads();
  open("/servers/creative/mods");
  await choose(jar("a.zip"), jar("con.jar"), jar("<b>x</b>.jar"), jar("empty.jar", 0), jar("big.jar", 100_000_001), jar("BLUEMAP-5.9-fabric.jar"), jar("new.jar"), jar("NEW.jar"));
  screen.getByText("7 files were left out");
  screen.getByText("Only files that end in .jar work here.");
  screen.getByText("<b>x</b>.jar");
  screen.getByText("And 2 more");
  expect(calls.map(({ name }) => name)).toEqual(["new.jar"]);
  act(() => calls[0].end());
});

test("several go one after the other, and leaving the page does not stop them", async () => {
  const calls = holdUploads();
  const router = open("/servers/creative/mods");
  await choose(jar("one.jar"), jar("two.jar"));
  expect(calls.map(({ name }) => name)).toEqual(["one.jar"]);
  act(() => calls[0].onProgress(0.55));
  screen.getByText("one.jar: 50 percent uploaded");
  expect(rows()[1]).toContain("Waiting");
  expect(closing()).toBe(true);
  await act(() => router.navigate("/servers/creative"));
  await act(async () => calls[0].end());
  expect(calls.map(({ name }) => name)).toEqual(["one.jar", "two.jar"]);
  await act(async () => calls[1].end());
  expect(said()).toEqual(["2 files are on the server"]);
  expect(closing()).toBe(false);
});

test("a cancel is silent, a break says so and can be tried again", async () => {
  const calls = holdUploads();
  open("/servers/creative/mods");
  await choose(jar("one.jar"), jar("two.jar"));
  await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Cancel" })[0]));
  expect(calls[0].signal.aborted).toBe(true);
  expect(said()).toEqual([]);
  await act(async () => calls[1].fail());
  expect(said()).toEqual(["two.jar was not uploaded"]);
  expect(rows()[1]).toContain("The upload broke off");
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Try again" })));
  expect(calls[2].name).toBe("two.jar");
  await act(async () => calls[2].end());
  expect(said()).toContain("two.jar is on the server");
});

test("one message for all that arrived and all that did not", async () => {
  const calls = holdUploads();
  const router = open("/servers/creative/mods");
  await choose(...["one", "two", "three", "four"].map((name) => jar(`${name}.jar`)));
  await act(async () => calls[0].end());
  await act(async () => calls[1].fail());
  // The row of the first one leaves with the page.
  await act(() => router.navigate("/servers/creative"));
  tell("creative", { state: "starting" });
  await act(async () => calls[2].fail());
  await act(async () => calls[3].end());
  expect(said()).toEqual(["2 files are on the server. 2 files were not uploaded. Creative is starting. Mods can only be changed while it is stopped."]);
  // Picked again: its failed row goes, the other one waits.
  tell("creative", { state: "offline" });
  await act(() => router.navigate("/servers/creative/mods"));
  await choose(jar("TWO.jar"));
  expect(rows().map((row) => row!.split(".jar")[0])).toEqual(["three", "TWO"]);
  expect(said()).toEqual([]);
  await act(async () => calls[4].end());
});

test("the same name asks once, and a no leaves out only that file", async () => {
  const calls = holdUploads();
  open("/servers/creative/mods");
  await choose(jar("BLUEPRINT-table-4.0.1.jar"), jar("new.jar"));
  screen.getByRole("alertdialog", { name: `Replace ${MOD}?` });
  expect(calls).toHaveLength(0);
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
  expect(calls.map(({ name, replace }) => [name, replace])).toEqual([["new.jar", false]]);
  await act(async () => calls[0].end());
  await choose(jar(MOD));
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Replace" })));
  expect([calls[1].name, calls[1].replace]).toEqual([MOD, true]);
  await act(async () => calls[1].end());
});

test("a server that starts while the question is open gets no file", async () => {
  const calls = holdUploads();
  open("/servers/creative/mods");
  await choose(jar(MOD));
  tell("creative", { state: "starting" });
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Replace" })));
  expect(calls).toHaveLength(0);
  expect(said()).toEqual(["Creative is starting. Mods can only be changed while it is stopped."]);
});

test("a restore locks adding too, and an upload that it ends says why", async () => {
  open("/servers/creative/mods");
  await choose(jar("new.jar", 10_000_000));
  await act(() => api.restoreBackup("creative", real("creative").backups[0].id));
  await waitFor(() => expect(said()).toEqual(["new.jar was not uploaded. A backup of Creative is being restored. Mods can be changed once that is done."]));
  const pick = screen.getByRole("button", { name: "Choose files" });
  expect(pick).toHaveProperty("disabled", true);
  expect(real("creative").mods!.some(({ name }) => name === "new.jar")).toBe(false);
});

test("without the password none of them goes", async () => {
  open("/servers/creative/mods", "admin", 0);
  const asks = vi.spyOn(api, "uploadMod");
  await choose(jar("one.jar"), jar("two.jar"));
  await screen.findByRole("alertdialog", { name: "Upload one.jar?" });
  await act(async () => void fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" })));
  expect(asks).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(rows().every((row) => row!.includes("Cancelled"))).toBe(true));
  expect(rows()).toHaveLength(2);
  expect(said()).toEqual([]);
});

test("signing out ends what is under way", async () => {
  const calls = holdUploads();
  open("/servers/creative/mods");
  await choose(jar("zero.jar"), jar("one.jar"), jar("two.jar"));
  await act(async () => calls.shift()!.end());
  act(() => useStore.setState({ session: { status: "signedOut" } }));
  expect(calls[0].signal.aborted).toBe(true);
  expect(closing()).toBe(false);
  await act(async () => {});
  expect(calls).toHaveLength(1);
  expect(said()).toEqual([]);
});

test("a yes to replace counts only for the file it was about", async () => {
  const calls = holdUploads();
  open("/servers/creative/mods");
  await choose(jar(MOD));
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Replace" })));
  await act(async () => calls[0].fail());
  const again = () => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Try again" })));
  await again();
  expect(calls).toHaveLength(2);
  await act(async () => calls[1].fail());
  // Someone else put another one there.
  tell("creative", { mods: real("creative").mods!.map((file) => (file.name === MOD ? { ...file, size: 5 } : file)) });
  await again();
  expect(calls).toHaveLength(2);
  await act(async () => void fireEvent.click(within(screen.getByRole("alertdialog", { name: `Replace ${MOD}?` })).getByRole("button", { name: "Replace" })));
  expect(calls[2].replace).toBe(true);
  await act(async () => calls[2].end());
});

test("a name from a stranger shows what is in it, as text", async () => {
  // Drawn as it is, it would read evilraj.jpg.
  const name = "<b>$t(mods.trust) evil\u202Egpj.jar";
  const shown = "<b>$t(mods.trust) evil\uFFFDgpj.jar";
  open("/servers/creative/mods");
  await toggle();
  tell("creative", { mods: [{ name, size: 1000, on: true }] });
  expect(document.querySelector(".modRow .beyListRow__title")!.textContent).toBe(shown);
  const removes = vi.spyOn(api, "removeMod").mockResolvedValue();
  fireEvent.click(screen.getByRole("button", { name: `Delete ${shown}` }));
  const question = await screen.findByRole("alertdialog", { name: `Delete ${shown}?` });
  await act(async () => void fireEvent.click(within(question).getByRole("button", { name: "Delete" })));
  expect(removes).toHaveBeenCalledWith("creative", name);
  await waitFor(() => expect(said()).toEqual([`${shown} is deleted`]));
});

test("a left out name shows what hides in it", async () => {
  open("/servers/creative/mods");
  // It would look like a fine name that is refused for no reason.
  await choose(jar("new\u200Blamps.jar"));
  expect(document.querySelector(".addMods__refused .selectable")!.textContent).toBe("new\uFFFDlamps.jar");
});
