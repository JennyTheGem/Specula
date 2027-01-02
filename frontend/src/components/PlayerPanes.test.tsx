import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev, type Server } from "../api";
import App from "../App";
import i18n from "../i18n";
import { applyEvent, useStore } from "../store";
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
  expect(said()).toEqual([`The request from ${name} is closed already`]);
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
  expect([field.value, said()]).toEqual(["neuling1", ["neuling1 was not added to the whitelist. Survival did not confirm it, so everything is as before."]]);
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
  expect(said()).toEqual(["Kupferkessel was not taken off the whitelist. Survival did not confirm it, so everything is as before."]);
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

type Code = ConstructorParameters<typeof ApiError>[0];
/** What the backend tells about Survival. */
const tell = (patch: Partial<Server>) => act(() => applyEvent({ type: "server", server: { ...useStore.getState().real.find(({ id }) => id === "survival")!, ...patch } }));
const toasts = () => getToasts().map(({ message, actionLabel }) => [message, actionLabel]);
const frame = () => act(() => new Promise<void>((resolve) => void requestAnimationFrame(() => resolve())));
const lists = () => [...document.querySelectorAll("section")].map((list) => [list.querySelector("h2")?.textContent, ...names(within(list))]);
/** Presses it in its list, and answers the question after it. */
const press = async (list: string, label: string, question?: "dialog" | "alertdialog") => {
  const button = (await pane(list)).getByRole("button", { name: label });
  button.focus();
  await act(async () => void fireEvent.click(button));
  if (!question) return;
  const dialog = await screen.findByRole(question);
  const submit = within(dialog).getByRole("button", { name: label.split(" ")[0] });
  await act(async () => void fireEvent.click(submit));
};
const BUSY: [Code, string][] = [
  ["wait", "Specula looked up too many names at Mojang. Try again in a minute."],
  ["mojangDown", "Mojang does not answer right now. Try again later."],
  ["busy", "Something else is happening to Survival right now. Try again in a moment."],
  ["noLine", "Specula has no connection to Survival right now. Try again in a moment."],
  ["notTaken", "Survival did not confirm it, so everything is as before."],
];
const WAITS = "Something else is happening to Survival right now. Try again in a moment.";
const NOT = "A ban still keeps them out and has to be lifted first.";

test.each([
  ["kick", "admin", "Playing now", "Kick Mossfox", "dialog", "Mossfox", "Mossfox was not kicked", WAITS, "offline", "Mossfox was not kicked. They have left the server already."],
  ["ban", "mira", "Playing now", "Ban Mossfox", "alertdialog", "Mossfox", "Mossfox was not banned", "The ban list is full.", "noSuchPlayer", "There is no Minecraft account called Mossfox"],
  ["unban", "mira", "Banned", "Unban", undefined, "xX_griefer_Xx", "xX_griefer_Xx is still banned", "The ban list is full.", "unknown", "xX_griefer_Xx is still banned. Survival is gone, or you have no role there any more."],
  ["answerRequest", "jonas", "Wants to join", "Accept Haselmaus", undefined, "Haselmaus", "Haselmaus was not accepted", "The whitelist is full.", "banned", `Haselmaus was not accepted. ${NOT}`],
  ["answerRequest", "jonas", "Wants to join", "Decline Haselmaus", undefined, "Haselmaus", "Haselmaus was not declined", WAITS, "unknown", "Haselmaus was not declined"],
] as const)("each refusal of %s says what happened and what helps, and the lists are as they were (%s, %s, %s)", async (key, as, list, label, question, name, not, full, last, end) => {
  open(as);
  await pane(list);
  const before = lists();
  const call = vi.spyOn(api, key);
  const lost = (["unreachable", "late", "broken", "noAnswer", "mayHaveRun"] as const).map((code): [Code, string] => [code, `No answer about ${name}. Check whether it worked.`]);
  const cases: [Code, string][] = [...[...BUSY, ["full", full] as const].map(([code, why]): [Code, string] => [code, `${not}. ${why}`]), ["failed", key === "kick" ? lost[0][1] : not], ...lost, [last, end], ["invalid", key === "kick" ? `${not}. Specula cannot send this name to a server.` : key.endsWith("ban") ? `${not}. Specula only finds this name once they have played on Survival.` : not], ["forbidden", `${not}. Your role does not allow that any more.`]];
  // A second kick could hit someone who is back already, also when Specula failed after it.
  const hopeless = [last, "invalid", "forbidden", ...(key === "kick" ? ["failed", ...lost.map(([code]) => code)] : [])];
  for (const [i, [code, text]] of cases.entries()) {
    call.mockRejectedValueOnce(new ApiError(code));
    await (i && !hopeless.includes(cases[i - 1][0]) ? again("Try again") : press(list, label, question));
    expect(toasts(), code).toEqual([[text, hopeless.includes(code) ? undefined : "Try again"]]);
    expect(lists(), code).toEqual(before);
    await frame();
    expect(document.activeElement, code).not.toBe(document.body);
  }
  expect(call).toHaveBeenCalledTimes(cases.length);
});

test("a kick that cannot work now says why: the server is off, its role is gone, two have the name", async () => {
  open("mira");
  await pane("Playing now");
  const call = vi.spyOn(api, "kick");
  const kick = async (code: Code, meanwhile: Partial<Server> = {}) => {
    toast.clear();
    call.mockImplementationOnce(async () => (await tell(meanwhile), Promise.reject(new ApiError(code))));
    await press("Playing now", "Kick Mossfox", "dialog");
    return toasts();
  };
  const fox = survival().online.find(({ name }) => name === "Mossfox")!;
  expect(await kick("unknown")).toEqual([["Mossfox was not kicked. Survival is gone, or you have no role there any more.", undefined]]);
  expect(await kick("busy")).toEqual([[`Mossfox was not kicked. ${WAITS}`, "Try again"]]);
  expect(await kick("notTaken", { online: [fox, { ...fox, name: "mossfox" }] })).toEqual([["Mossfox was not kicked. Two players on Survival have this name right now. It works once one of them has left.", undefined]]);
  await tell({ online: [fox] });
  for (const state of ["offline", "crashed"] as const) {
    expect(await kick("offline", { state })).toEqual([["Mossfox was not kicked. Survival is not running any more.", undefined]]);
    await tell({ state: "online" });
  }
});

test("while the server is off a refused ban says that its list cannot be read, and nobody tries that again", async () => {
  open("mira");
  await pane("Whitelist");
  await tell({ state: "offline", online: [] });
  vi.spyOn(api, "unban").mockRejectedValue(new ApiError("notTaken"));
  vi.spyOn(api, "ban").mockRejectedValue(new ApiError("notTaken"));
  const why = "Specula cannot read banned-players.json of Survival, so everything is as before.";
  await press("Banned", "Unban");
  expect(toasts()).toEqual([[`xX_griefer_Xx is still banned. ${why}`, undefined]]);
  toast.clear();
  const ban = async () => {
    fireEvent.contextMenu((await pane("Whitelist")).getByRole("link", { name: "Kupferkessel" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Ban" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    return () => act(async () => void fireEvent.click(dialog.getByRole("button", { name: "Ban" })));
  };
  await (await ban())();
  expect(toasts()).toEqual([[`Kupferkessel was not banned. ${why}`, undefined]]);
  toast.clear();
  // It crashed while the ban was on its way: nobody looked at the list.
  await tell({ state: "online" });
  const send = await ban();
  vi.spyOn(api, "ban").mockImplementationOnce(async () => (await tell({ state: "crashed" }), Promise.reject(new ApiError("notTaken"))));
  await send();
  expect(toasts()).toEqual([["Kupferkessel was not banned. Survival did not confirm it, so everything is as before.", "Try again"]]);
});

test("trying an unban again goes by how the server is then, not by how it was at the first try", async () => {
  open("mira");
  await pane("Banned");
  const call = vi.spyOn(api, "unban");
  const unread = "xX_griefer_Xx is still banned. Specula cannot read banned-players.json of Survival, so everything is as before.";
  const notConfirmed = "xX_griefer_Xx is still banned. Survival did not confirm it, so everything is as before.";
  const refuse = (code: Code, meanwhile?: Partial<Server>) => call.mockImplementationOnce(async () => (meanwhile && (await tell(meanwhile)), Promise.reject(new ApiError(code))));
  await tell({ state: "stopping" });
  refuse("busy");
  await press("Banned", "Unban");
  await tell({ state: "offline", online: [] });
  refuse("notTaken");
  await again("Try again");
  expect(toasts()).toEqual([[unread, undefined]]);
  // The other way round: it is up at the second try and crashes during it.
  refuse("busy");
  await press("Banned", "Unban");
  await tell({ state: "online" });
  refuse("notTaken", { state: "crashed" });
  await again("Try again");
  expect(toasts()).toEqual([[notConfirmed, "Try again"]]);
  // And it came up while the answer was on its way.
  refuse("notTaken", { state: "online" });
  await again("Try again");
  expect(toasts()).toEqual([[notConfirmed, "Try again"]]);
});

test("someone who is shown by an id cannot be banned and the menu says why, a Bedrock name can", async () => {
  open("mira");
  const white = await pane("Whitelist");
  const id = "00000000-0000-4000-8000-000000000001";
  tellList([id, ".Steve", ...survival().whitelist]);
  const entry = async (name: string) => {
    fireEvent.contextMenu(white.getByRole("link", { name }));
    const found = await screen.findByRole("menuitem", { name: /^Ban/ });
    return [found.textContent, found.getAttribute("aria-disabled") ?? String((found as HTMLButtonElement).disabled ?? false)];
  };
  expect(await entry(id)).toEqual(["BanOnly an id is known here. A ban needs the name.", "true"]);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(await entry(".Steve")).toEqual(["Ban", "false"]);
});

test("someone else answered a moment before and the live data does not say so yet: the row goes, one quiet line, nobody is on the whitelist for it", async () => {
  open("mira");
  const asks = await pane("Wants to join");
  const white = await pane("Whitelist");
  const { requests, whitelist, discordNames } = survival();
  const [{ name }] = requests;
  const before = names(white);
  vi.spyOn(api, "answerRequest").mockRejectedValueOnce(new ApiError("gone"));
  await press("Wants to join", `Accept ${name}`);
  expect(getToasts()).toMatchObject([{ message: `The request from ${name} is closed already`, variant: "info" }]);
  expect(getToasts()[0].actionLabel).toBeUndefined();
  expect([names(asks).includes(name), names(white)]).toEqual([false, before]);
  await frame();
  expect(document.activeElement?.textContent).toBe("Wants to join");
  // The other one said yes.
  await tell({ requests: requests.slice(1), whitelist: [name, ...whitelist], discordNames });
  expect([names(asks).includes(name), names(white)]).toEqual([false, [name, ...before]]);
  expect(useStore.getState().waiting).toEqual([]);
  expect(said()).toHaveLength(1);
});

test("a ban that came while the answer was on its way is called a ban, not someone else's answer", async () => {
  open("mira");
  const asks = await pane("Wants to join");
  const [{ name }, ...others] = survival().requests;
  let refuse = (_: Error) => {};
  vi.spyOn(api, "answerRequest").mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
  await press("Wants to join", `Accept ${name}`);
  await tell({ requests: others, banned: [{ player: name, until: null, reason: "" }, ...survival().banned] });
  await act(async () => refuse(new ApiError("banned")));
  expect(toasts()).toEqual([[`${name} was not accepted. ${NOT}`, undefined]]);
  expect([names(asks).includes(name), survival().whitelist.includes(name)]).toEqual([false, false]);
});

test("they leave while the kick is on its way: the focus goes to the list at once, and the answer says that they left", async () => {
  open("mira");
  const online = await pane("Playing now");
  let refuse = (_: Error) => {};
  vi.spyOn(api, "kick").mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
  await press("Playing now", "Kick Mossfox", "dialog");
  await waitFor(() => expect(document.activeElement).toBe(online.getByRole("button", { name: "Kick Mossfox" })));
  await tell({ online: survival().online.filter((p) => p.name !== "Mossfox") });
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Playing now"));
  expect(said()).toEqual([]);
  await act(async () => refuse(new ApiError("offline")));
  expect(toasts()).toEqual([["Mossfox was not kicked. They have left the server already.", undefined]]);
  expect(names(online)).not.toContain("Mossfox");
});

test("a ban whose answer got lost is a ban once the live data has it", async () => {
  open("mira");
  await pane("Playing now");
  let refuse = (_: Error) => {};
  vi.spyOn(api, "ban").mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
  await press("Playing now", "Ban Mossfox", "alertdialog");
  await tell({ online: survival().online.filter((p) => p.name !== "Mossfox"), banned: [{ player: "Mossfox", until: null, reason: "" }, ...survival().banned] });
  await act(async () => refuse(new ApiError("late")));
  expect(toasts()).toEqual([["Mossfox is banned", undefined]]);
});

test.each([["1 hour", "No answer about Mossfox. Check whether it worked.", "Try again"], ["7 days", "Mossfox is banned for 7 days", undefined]])("a ban for 7 days without an answer, and the live data has one for %s: only the same end is the same ban", async (there, text, button) => {
  open("mira");
  fireEvent.click((await pane("Playing now")).getByRole("button", { name: "Ban Mossfox" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  fireEvent.click(dialog.getByRole("radio", { name: "7 days" }));
  let refuse = (_: Error) => {};
  vi.spyOn(api, "ban").mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
  await act(async () => void fireEvent.click(dialog.getByRole("button", { name: "Ban" })));
  await tell({ banned: [{ player: "Mossfox", until: Date.now() + (there === "7 days" ? 168 : 1) * 3_600_000 - 9000, reason: "" }, ...survival().banned] });
  await act(async () => refuse(new ApiError("unreachable")));
  expect(toasts()).toEqual([[text, button]]);
});

test.each([
  ["mira", "Accept", true, "Haselmaus can join now"],
  // A helper does not see the whitelist, and nobody sees who declined.
  ["jonas", "Accept", false, "The request from Haselmaus is closed already"],
  ["mira", "Decline", false, "The request from Haselmaus is closed already"],
  ["mira", "Accept", false, "The request from Haselmaus is closed already"],
] as const)("the answer to %s's %s got lost and the live data has no request any more (on the list: %s): it says only what is sure", async (as, label, isOn, text) => {
  open(as);
  await pane("Wants to join");
  let refuse = (_: Error) => {};
  vi.spyOn(api, "answerRequest").mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
  await press("Wants to join", `${label} Haselmaus`);
  await tell({ requests: survival().requests.filter(({ name }) => name !== "Haselmaus"), whitelist: [...(isOn ? ["Haselmaus"] : []), ...useStore.getState().real.find(({ id }) => id === "survival")!.whitelist] });
  await act(async () => refuse(new ApiError("late")));
  expect(toasts()).toEqual([[text, undefined]]);
});

test("the answer got lost before the live data had it: trying again finds it closed, and nobody else is named", async () => {
  open("mira");
  const asks = await pane("Wants to join");
  vi.spyOn(api, "answerRequest").mockRejectedValueOnce(new ApiError("unreachable")).mockRejectedValueOnce(new ApiError("gone"));
  await press("Wants to join", "Accept Haselmaus");
  expect(toasts()).toEqual([["No answer about Haselmaus. Check whether it worked.", "Try again"]]);
  await again("Try again");
  expect(toasts()).toEqual([["The request from Haselmaus is closed already", undefined]]);
  expect(names(asks)).not.toContain("Haselmaus");
});

test("the focus is taken back once after the row left, and then it stays where the person put it", async () => {
  open("mira");
  const online = await pane("Playing now");
  let refuse = (_: Error) => {};
  vi.spyOn(api, "kick").mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
  await press("Playing now", "Kick Mossfox", "dialog");
  await waitFor(() => expect(document.activeElement).toBe(online.getByRole("button", { name: "Kick Mossfox" })));
  await tell({ online: survival().online.filter((p) => p.name !== "Mossfox") });
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Playing now"));
  act(() => (document.activeElement as HTMLElement).blur());
  await tell({ cpu: 9 });
  await frame();
  expect(document.activeElement).toBe(document.body);
  await act(async () => refuse(new ApiError("offline")));
  await frame();
  expect(document.activeElement).toBe(document.body);
});

test("live data that comes before a refusal does not keep what was shown ahead", async () => {
  open("mira");
  const list = await pane("Banned");
  const before = names(list);
  let refuse = (_: Error) => {};
  vi.spyOn(api, "unban").mockReturnValueOnce(new Promise((_, reject) => (refuse = reject)));
  await press("Banned", "Unban");
  await tell({ cpu: 7, whitelist: survival().whitelist.slice(1) });
  expect(names(list)).toEqual(before.slice(1));
  await act(async () => refuse(new ApiError("noLine")));
  expect([names(list), survival().cpu]).toEqual([before, 7]);
  expect(toasts()).toEqual([["xX_griefer_Xx is still banned. Specula has no connection to Survival right now. Try again in a moment.", "Try again"]]);
});

test("a reload in the middle shows what the server has, and nothing that still waited", async () => {
  open("jonas");
  const before = names(await pane("Wants to join"));
  const call = hold("answerRequest");
  await press("Wants to join", `Accept ${before[0]}`);
  cleanup();
  useStore.setState({ session: null, servers: [], real: [], loaded: false, waiting: [], running: {}, turns: new Map() });
  open("jonas");
  expect(names(await pane("Wants to join"))).toEqual(before);
  await call.pass();
  expect(names(await pane("Wants to join"))).toEqual(before.slice(1));
});

test("a banned name typed for the whitelist says so in both languages and stays in the field", async () => {
  open("admin");
  const white = await pane("Whitelist");
  const field = white.getByLabelText<HTMLInputElement>("Minecraft name");
  const add = async () => {
    fireEvent.change(field, { target: { value: "xX_griefer_Xx" } });
    await act(async () => void fireEvent.submit(field.closest("form")!));
    return toasts();
  };
  expect(await add()).toEqual([[`xX_griefer_Xx was not added to the whitelist. ${NOT}`, undefined]]);
  expect([field.value, names(white).includes("xX_griefer_Xx")]).toEqual(["xX_griefer_Xx", false]);
  await i18n.changeLanguage("de");
  expect(await add()).toEqual([["xX_griefer_Xx kam nicht auf die Whitelist. Es gilt noch ein Bann, der zuerst aufgehoben werden muss.", undefined]]);
});

test("a helper answers requests and has nothing to kick, ban or unban with", async () => {
  open("jonas");
  await pane("Wants to join");
  expect(screen.getAllByRole("button", { name: /^(Accept|Decline) / })).toHaveLength(survival().requests.length * 2);
  expect(screen.queryAllByRole("button", { name: /^(Kick|Ban|Unban|Remove)/ })).toEqual([]);
  for (const work of [() => api.kick("survival", "Mossfox", ""), () => api.ban("survival", "Mossfox", ""), () => api.unban("survival", "xX_griefer_Xx")]) await expect(work()).rejects.toThrow("Not allowed");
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
