import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";
import { lay } from "../waiting";
import { getToasts, toast } from "./beyond/primitives/toast/toastQueue";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  // Nobody comes or goes on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  await i18n.changeLanguage("en");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  dev!.setAnswers({ fail: false, slow: false });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (as: string) => {
  localStorage.setItem("specula-sample-session", as);
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers/survival/players"] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return router;
};
const pane = async (title: string) => {
  const box = within((await screen.findByRole("heading", { name: title })).closest("section")!);
  const field = box.getByLabelText<HTMLInputElement>(`Search in ${title}`);
  return { ...box, field, find: (text: string) => fireEvent.change(field, { target: { value: text } }), names: () => box.queryAllByRole("listitem").length };
};

test("every list searches by Minecraft and Discord name, on its own", async () => {
  open("admin");
  const white = await pane("Whitelist");
  const online = await pane("Playing now");
  const [all, playing] = [white.names(), online.names()];
  expect(all).toBeGreaterThan(1);
  white.find("  KUPFER ");
  expect(white.names()).toBe(1);
  white.getByText("Kupferkessel");
  expect(white.queryByText(/@/)).toBeNull();
  // Only the Discord name fits, so the row shows it.
  white.find("@kessel.k");
  white.getByText("Kupferkessel");
  white.getByText(/@kessel\.k/);
  white.getByText("1 player found");
  white.find("nobody here");
  expect(white.names()).toBe(0);
  white.getByText('Nobody matches "nobody here"');
  expect(online.names()).toBe(playing);
  fireEvent.click(white.getByRole("button", { name: "Clear the search" }));
  expect([white.names(), white.field.value]).toEqual([all, ""]);
});

test("requests: a helper searches them too, and an accepted last match leaves the field", async () => {
  open("jonas");
  const asks = await pane("Wants to join");
  const [{ name, discord }] = useStore.getState().servers[0].requests;
  asks.find(discord!);
  expect(asks.names()).toBe(1);
  await act(async () => void fireEvent.click(asks.getByRole("button", { name: `Accept ${name}` })));
  await asks.findByText(`Nobody matches "${discord}"`);
  expect(asks.field.value).toBe(discord);
  expect(screen.queryByRole("heading", { name: "Whitelist" })).toBeNull();
});

test("a request from a link says so, for a helper too: the search finds it only by its name, and there is no Discord name to copy", async () => {
  open("jonas");
  const asks = await pane("Wants to join");
  const row = asks.getByRole("link", { name: "Moosbart" }).closest("li")!;
  expect(row.textContent).toContain("From a link, ");
  expect(row.textContent).not.toContain("@");
  for (const [query, found] of [["moos", 1], ["link", 0], ["null", 0], ["@", 3], ["haselm", 1]] as const) {
    asks.find(query);
    expect([query, asks.names()]).toEqual([query, found]);
  }
  asks.find("");
  const entryOf = async (name: string) => {
    fireEvent.contextMenu(asks.getByRole("link", { name }));
    const entry = await screen.findByRole("menuitem", { name: "Copy Discord name" });
    const off = entry.getAttribute("aria-disabled") === "true" || entry.hasAttribute("disabled");
    fireEvent.keyDown(entry, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menuitem")).toBeNull());
    return off;
  };
  expect([await entryOf("Moosbart"), await entryOf("Haselmaus")]).toEqual([true, false]);
});

test("two of one name: accepting one closes both at once and a failure brings both back, declining closes one", async () => {
  open("admin");
  const asks = await pane("Wants to join");
  const [first] = survival().requests;
  act(() => dev!.triggers.requestLink.run({ ...survival(), requests: [{ ...first, id: "twin", name: "moosbart", discord: "moos.b" }, ...survival().requests] }));
  const before = names(asks);
  expect(before).toHaveLength(5);
  const call = hold("answerRequest");
  fireEvent.click(asks.getByRole("button", { name: "Accept Moosbart" }));
  expect(names(asks)).toEqual(before.filter((name) => !/^moosbart$/i.test(name!)));
  await call.fail();
  expect(names(asks)).toEqual(before);
  fireEvent.click(asks.getByRole("button", { name: "Decline moosbart" }));
  await call.pass();
  expect(names(asks)).toEqual(before.filter((name) => name !== "moosbart"));
  // By hand it closes at once too, and comes back with a failure.
  const byHand = hold("allow");
  const white = await pane("Whitelist");
  const field = white.getByLabelText<HTMLInputElement>("Minecraft name");
  fireEvent.change(field, { target: { value: "MOOSBART" } });
  fireEvent.submit(field.closest("form")!);
  expect(names(asks)).not.toContain("Moosbart");
  await byHand.fail();
  expect(names(asks)).toContain("Moosbart");
});

test("a ban from a list asks for a reason: Escape bans nobody, Enter bans, the focus goes to the pane's title", async () => {
  open("admin");
  const online = await pane("Playing now");
  const banned = () => useStore.getState().servers[0].banned.some((b) => b.player === "Kupferkessel");
  const ask = async () => {
    const button = online.getByRole("button", { name: "Ban Kupferkessel" });
    button.focus();
    fireEvent.click(button);
    const dialog = within(await screen.findByRole("alertdialog", { name: "Ban Kupferkessel?" }));
    const field = dialog.getByLabelText<HTMLInputElement>("Reason, shown to the player (optional)");
    await waitFor(() => expect(document.activeElement).toBe(field));
    return { ...dialog, field, button };
  };

  const first = await ask();
  first.getByText("Kupferkessel is disconnected and cannot join until you unban them.");
  expect(first.getByRole("button", { name: "Ban" }).className).toContain("beyBtn--danger");
  expect(first.field.maxLength).toBe(200);
  fireEvent.change(first.field, { target: { value: "Never mind" } });
  await act(async () => void fireEvent.keyDown(first.field, { key: "Escape" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(banned()).toBe(false);
  expect(document.activeElement).toBe(first.button);

  const second = await ask();
  expect(second.field.value).toBe("");
  // A held Enter does not send the form.
  expect(fireEvent.keyDown(second.field, { key: "Enter", repeat: true })).toBe(false);
  fireEvent.change(second.field, { target: { value: "  Took my boat " } });
  await act(async () => void fireEvent.submit(second.field.closest("form")!));
  await waitFor(() => expect(banned()).toBe(true));
  expect((await api.player("survival", "Kupferkessel"))!.marks![0]).toMatchObject({ action: "ban", reason: "Took my boat" });
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Playing now"));
});

test("a ban can have an end: the question says so and the list shows what is left", async () => {
  open("admin");
  const online = await pane("Playing now");
  const ask = async (name: string) => {
    fireEvent.click(online.getByRole("button", { name: `Ban ${name}` }));
    return within(await screen.findByRole("alertdialog", { name: `Ban ${name}?` }));
  };

  const dialog = await ask("Kupferkessel");
  expect(dialog.getByRole("radio", { name: "Forever" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(dialog.getByRole("radio", { name: "7 days" }));
  dialog.getByText("Kupferkessel is disconnected and cannot join for 7 days, unless you unban them sooner.");
  await act(async () => void fireEvent.click(dialog.getByRole("button", { name: "Ban" })));

  const list = await pane("Banned");
  await list.findByText("7 days left");
  // The next question starts at forever again.
  expect((await ask("Mossfox")).getByRole("radio", { name: "Forever" }).getAttribute("aria-checked")).toBe("true");
});

const survival = () => useStore.getState().servers.find((server) => server.id === "survival")!;
/** What the backend tells about the whitelist. */
const tellList = (whitelist: string[]) =>
  act(() =>
    useStore.setState(({ real: old, waiting }) => {
      const real = old.map((server) => (server.id === "survival" ? { ...server, whitelist } : server));
      return { real, ...lay(real, waiting) };
    }),
  );
const said = () => getToasts().map(({ message }) => message);
/** The next calls wait until they are let through, or fail. */
function hold(key: "answerRequest" | "allow" | "disallow" | "unban" | "kick" | "ban") {
  const real = api[key] as (...args: unknown[]) => Promise<void>;
  const waiting: ((fail: boolean) => void)[] = [];
  const spy = vi.spyOn(api, key).mockImplementation((async (...args: unknown[]) => {
    if (await new Promise<boolean>((resolve) => waiting.push(resolve))) throw new Error("no");
    return real(...args);
  }) as never);
  const next = (fail: boolean) => act(async () => waiting.shift()!(fail));
  return { spy, pass: () => next(false), fail: () => next(true) };
}
const names = (box: { queryAllByRole: typeof screen.queryAllByRole }) => box.queryAllByRole("listitem").map((row) => row.querySelector(".playerLink")!.textContent);
/** Holds back every timeout, so that only pass() brings the late loading look, however slow the machine is. */
const holdClock = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const again = (label: string) => act(async () => getToasts().find((one) => one.actionLabel === label)!.action!());

test("accepting shows everywhere before the answer, and only the answer says that it worked", async () => {
  open("admin");
  const asks = await pane("Wants to join");
  const white = await pane("Whitelist");
  const { name } = survival().requests[0];
  const call = hold("answerRequest");
  const button = asks.getByRole("button", { name: `Accept ${name}` });
  button.focus();
  fireEvent.click(button);
  expect(names(asks)).not.toContain(name);
  expect(names(white)[0]).toBe(name);
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Wants to join"));
  expect(said()).toEqual([]);
  await call.pass();
  expect(said()).toEqual([`${name} can join now`]);
  expect([names(white).filter((one) => one === name).length, survival().discordNames[0].player]).toEqual([1, name]);
});

test("a double click on accept is one answer: the next request moves under the pointer", async () => {
  open("admin");
  const asks = await pane("Wants to join");
  const before = names(asks);
  expect(before.length).toBeGreaterThan(1);
  const press = (detail: number) => fireEvent.click(asks.getAllByRole("button", { name: /^Accept/ })[0], { detail });
  const { pass } = hold("answerRequest");
  press(1);
  press(2);
  expect(names(asks)).toEqual(before.slice(1));
  await pass();
  expect(names(asks)).toEqual(before.slice(1));
});

test("a failed answer brings the request back to its place, Try again sends it once more", async () => {
  open("jonas");
  const asks = await pane("Wants to join");
  const before = names(asks);
  const call = hold("answerRequest");
  fireEvent.click(asks.getByRole("button", { name: `Decline ${before[1]}` }));
  expect(names(asks)).toEqual(before.filter((_, i) => i !== 1));
  await call.fail();
  expect(names(asks)).toEqual(before);
  expect(said()).toEqual([`${before[1]} was not declined`]);
  await again("Try again");
  expect(names(asks)).not.toContain(before[1]);
  await call.pass();
  expect(said()).toContain(`${before[1]} was declined`);
  expect(survival().requests).toHaveLength(before.length - 1);
});

test("someone else answered it meanwhile: it stays away and says so", async () => {
  open("admin");
  const asks = await pane("Wants to join");
  const [{ id, name }] = survival().requests;
  const real = api.answerRequest;
  const call = hold("answerRequest");
  fireEvent.click(asks.getByRole("button", { name: `Accept ${name}` }));
  await act(() => real("survival", id, false));
  await call.pass();
  expect(said()).toEqual([`Someone else already answered ${name}`]);
  expect(names(asks)).not.toContain(name);
  expect(survival().whitelist).not.toContain(name);
});

test("off the whitelist at once, Undo puts the name on it at once", async () => {
  open("admin");
  const white = await pane("Whitelist");
  const off = hold("disallow");
  fireEvent.click(white.getByRole("button", { name: "Remove Kupferkessel" }));
  expect(names(white)).not.toContain("Kupferkessel");
  await off.pass();
  expect(said()).toEqual(["Kupferkessel is off the whitelist"]);
  const on = hold("allow");
  await again("Undo");
  expect(on.spy.mock.calls).toEqual([["survival", "Kupferkessel", true]]);
  expect(names(white)[0]).toBe("Kupferkessel");
  await on.fail();
  expect(names(white)).not.toContain("Kupferkessel");
  expect(said()).toContain("Kupferkessel was not added to the whitelist");
});

test("a failed removal puts the player back in the old place, also after leaving the page meanwhile", async () => {
  const router = open("admin");
  const before = names(await pane("Whitelist"));
  const off = hold("disallow");
  fireEvent.click(screen.getByRole("button", { name: `Remove ${before[1]}` }));
  await act(() => router.navigate("/servers"));
  await act(() => router.navigate("/servers/survival/players"));
  expect(names(await pane("Whitelist"))).toEqual(before.filter((_, i) => i !== 1));
  await off.fail();
  expect(names(await pane("Whitelist"))).toEqual(before);
  expect(said()).toEqual([`${before[1]} was not taken off the whitelist`]);
});

test("adding empties the field at once, a failure gives the name back unless something new is in it", async () => {
  open("admin");
  const white = await pane("Whitelist");
  const field = white.getByLabelText<HTMLInputElement>("Minecraft name");
  const call = hold("allow");
  const add = (name: string) => {
    fireEvent.change(field, { target: { value: name } });
    fireEvent.submit(field.closest("form")!);
  };
  add(" Neuling1 ");
  expect([field.value, names(white)[0]]).toEqual(["", "Neuling1"]);
  await call.fail();
  expect([field.value, names(white)[0] === "Neuling1"]).toEqual(["Neuling1", false]);
  // Trying again from the message takes it out of the field again.
  await again("Try again");
  expect(field.value).toBe("");
  await call.pass();
  expect([field.value, names(white)[0]]).toEqual(["", "Neuling1"]);
  // Off again later: it does not come back into the field.
  await act(() => api.disallow("survival", "Neuling1"));
  expect(field.value).toBe("");

  add("Neuling2");
  fireEvent.change(field, { target: { value: "Neu" } });
  await call.fail();
  expect(field.value).toBe("Neu");
});

test("no Undo for a player who is shown by an id or a Bedrock name", async () => {
  open("admin");
  const white = await pane("Whitelist");
  const id = "00000000-0000-4000-8000-000000000001";
  tellList([id, ".Steve", ...survival().whitelist]);
  for (const name of [id, ".Steve"]) {
    toast.clear();
    await act(async () => void fireEvent.click(white.getByRole("button", { name: `Remove ${name}` })));
    expect(getToasts().map(({ message, actionLabel }) => [message, actionLabel])).toEqual([[`${name} is off the whitelist`, undefined]]);
  }
});

test("other news of the server with the name in it is no answer yet: after a refusal the field has the name again", async () => {
  open("admin");
  const white = await pane("Whitelist");
  const field = white.getByLabelText<HTMLInputElement>("Minecraft name");
  const before = survival().whitelist;
  const add = async (ends: () => Promise<void>) => {
    fireEvent.change(field, { target: { value: "neuling1" } });
    let end = (_: Promise<void>) => {};
    vi.spyOn(api, "allow").mockReturnValueOnce(new Promise((resolve) => (end = resolve)));
    fireEvent.submit(field.closest("form")!);
    tellList(["Neuling1", ...before]);
    expect(field.value).toBe("");
    await act(async () => end(ends()));
  };
  // The refusal can come before the news that takes the name off again.
  await add(() => Promise.reject(new ApiError("notTaken")));
  tellList(before);
  expect([field.value, said()]).toEqual(["neuling1", ["neuling1 was not added to the whitelist. Survival did not confirm the change, so the whitelist is as before."]]);
  toast.clear();
  await add(() => Promise.resolve());
  expect([field.value, said()]).toEqual(["", ["Neuling1 is on the whitelist"]]);
  tellList(before);
  expect(field.value).toBe("");
});

test("a list the server did not take says why, and a name nobody has gets no other try", async () => {
  open("mira");
  const white = await pane("Whitelist");
  const field = white.getByLabelText<HTMLInputElement>("Minecraft name");
  const add = async (code: ConstructorParameters<typeof ApiError>[0]) => {
    toast.clear();
    vi.spyOn(api, "allow").mockRejectedValueOnce(new ApiError(code));
    fireEvent.change(field, { target: { value: "Neuling_1" } });
    await act(async () => void fireEvent.submit(field.closest("form")!));
    return getToasts().map(({ message, actionLabel }) => [message, actionLabel]);
  };
  const not = "Neuling_1 was not added to the whitelist";
  expect(await add("noSuchPlayer")).toEqual([["There is no Minecraft account called Neuling_1", undefined]]);
  expect(field.value).toBe("Neuling_1");
  expect(await add("wait")).toEqual([[`${not}. Specula looked up too many names at Mojang. Try again in a minute.`, "Try again"]]);
  expect(await add("mojangDown")).toEqual([[`${not}. Mojang does not answer right now. Try again later.`, "Try again"]]);
  expect(await add("busy")).toEqual([[`${not}. Something else is happening to Survival right now. Try again in a moment.`, "Try again"]]);
  expect(await add("full")).toEqual([[`${not}. The whitelist is full.`, "Try again"]]);
  expect(await add("failed")).toEqual([[not, "Try again"]]);
  toast.clear();
  vi.spyOn(api, "disallow").mockRejectedValueOnce(new ApiError("notTaken"));
  await act(async () => void fireEvent.click(white.getByRole("button", { name: "Remove Kupferkessel" })));
  expect(said()).toEqual(["Kupferkessel was not taken off the whitelist. Survival did not confirm the change, so the whitelist is as before."]);
  vi.spyOn(api, "disallow").mockRejectedValueOnce(new ApiError("noLine"));
  await i18n.changeLanguage("de");
  await act(async () => void fireEvent.click(white.getByRole("button", { name: "Kupferkessel entfernen" })));
  expect(said().at(-1)).toBe("Kupferkessel ist noch auf der Whitelist. Specula hat gerade keine Verbindung zu Survival. Versuch es gleich noch einmal.");
});

test("a kick shows on its button, cannot be pressed twice, and keeps the reason for another try", async () => {
  open("mira");
  const online = await pane("Playing now");
  const button = (what: string) => online.getByRole("button", { name: `${what} Mossfox` });
  const call = hold("kick");
  fireEvent.click(button("Kick"));
  const dialog = within(await screen.findByRole("dialog", { name: "Kick Mossfox?" }));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: "Idle" } });
  holdClock();
  await act(async () => void fireEvent.submit(dialog.getByRole("textbox").closest("form")!));
  expect(button("Kick").getAttribute("aria-busy")).toBe("true");
  await pass(149);
  expect(button("Ban").getAttribute("aria-disabled")).toBeNull();
  await pass(1);
  expect(button("Ban").getAttribute("aria-disabled")).toBe("true");
  vi.useRealTimers();
  fireEvent.click(button("Kick"));
  fireEvent.click(button("Ban"));
  expect([call.spy.mock.calls.length, screen.queryByRole("alertdialog"), said()]).toEqual([1, null, []]);
  await call.fail();
  expect([said(), names(online).includes("Mossfox")]).toEqual([["Mossfox was not kicked"], true]);
  expect(button("Kick").getAttribute("aria-busy")).toBeNull();
  await again("Try again");
  await call.pass();
  expect(call.spy.mock.calls.map((args) => args[2])).toEqual(["Idle", "Idle"]);
  expect(said()).toContain("Mossfox was kicked");
  expect(names(online)).not.toContain("Mossfox");
});

test("a ban from the menu shows over the face in a list without that button", async () => {
  open("admin");
  const white = await pane("Whitelist");
  const row = () => white.getByRole("link", { name: "Kupferkessel" }).closest("li")!;
  const call = hold("ban");
  fireEvent.contextMenu(white.getByRole("link", { name: "Kupferkessel" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Ban" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  holdClock();
  await act(async () => void fireEvent.click(dialog.getByRole("button", { name: "Ban" })));
  await pass(149);
  expect(row().dataset.beyStatus).toBeUndefined();
  await pass(1);
  expect(row().dataset.beyStatus).toBe("loading");
  vi.useRealTimers();
  expect(white.getByRole("button", { name: "Remove Kupferkessel" }).getAttribute("aria-disabled")).toBe("true");
  // The list with the button has it there.
  const online = await pane("Playing now");
  expect(online.getByRole("button", { name: "Ban Kupferkessel" }).getAttribute("aria-busy")).toBe("true");
  expect(online.getByRole("link", { name: "Kupferkessel" }).closest("li")!.dataset.beyStatus).toBeUndefined();
  await call.pass();
  expect(names(white)).not.toContain("Kupferkessel");
});

test("an unban shows at once and comes back when it fails", async () => {
  open("mira");
  const list = await pane("Banned");
  const before = names(list);
  const call = hold("unban");
  fireEvent.click(list.getAllByRole("button", { name: "Unban" })[0]);
  expect(names(list)).toEqual(before.slice(1));
  await call.fail();
  expect([names(list), said()]).toEqual([before, [`${before[0]} is still banned`]]);
});

test("before the servers are there: the lists of the role, with their titles", async () => {
  for (const [as, columns] of [["admin", 4], ["jonas", 2]] as const) {
    dev!.setAnswers({ slow: true });
    open(as);
    await screen.findByRole("status", { name: "Loading servers" });
    const board = document.querySelector(".board")!;
    expect(board.querySelectorAll(".column")).toHaveLength(columns);
    expect(board.querySelector("h2")!.textContent).toBe("Wants to join");
    expect(document.querySelectorAll(".playHoursPane")).toHaveLength(as === "admin" ? 1 : 0);
    dev!.setAnswers({ slow: false });
    cleanup();
    useStore.setState({ session: null, servers: [], real: [], loaded: false });
  }
});
