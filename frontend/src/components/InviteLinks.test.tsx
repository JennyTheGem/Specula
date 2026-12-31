import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { setSession, useStore } from "../store";
import { getToasts, toast } from "./beyond/primitives/toast/toastQueue";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  toast.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "clipboard");
  vi.unstubAllGlobals();
});

async function page(as: string, path = "/servers/survival/players") {
  localStorage.setItem("specula-sample-session", as);
  useStore.setState({ session: null, servers: [], loaded: false });
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />);
  await screen.findByRole("heading", { name: "Wants to join" });
}
const opener = () => screen.queryByRole("button", { name: /^Invite links/ });
const dialog = () => screen.queryByRole("dialog");
const inside = () => within(dialog()!);
const button = (name: string | RegExp) => inside().getByRole("button", { name });
const rows = () => inside().queryAllByRole("listitem").map((row) => row.querySelector(".beyListRow__main")!.textContent);
const links = () => dev!.servers()[0].links!;

async function open(as = "mira") {
  await page(as);
  fireEvent.click(opener()!);
  await waitFor(() => expect(document.activeElement).toBe(button("Make link")));
}

/** Escape and a click beside it leave the dialog open. A closing one stays for its motion. */
async function leaveAlone() {
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  const layer = dialog()!.parentElement!;
  for (const type of ["pointerDown", "mouseDown", "mouseUp", "click"] as const) fireEvent[type](layer);
  await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
  expect(dialog()).not.toBeNull();
}

/** Keeps every call of one function waiting until the test lets it through or fails it. */
function hold(name: "makeLink" | "endLink") {
  const real = api[name] as (...args: unknown[]) => Promise<unknown>;
  const calls: { pass: () => void; fail: () => void }[] = [];
  const spy = vi.spyOn(api, name).mockImplementation(((...args: unknown[]) => new Promise((resolve, reject) => calls.push({ pass: () => resolve(real(...args)), fail: () => reject(new Error("no")) }))) as never);
  return { spy, pass: (i = 0) => act(async () => calls[i].pass()), fail: (i = 0) => act(async () => calls[i].fail()) };
}

test("the button is on the players page only, and not for a helper", async () => {
  await page("mira");
  expect(opener()).not.toBeNull();
  cleanup();
  await page("mira", "/servers/survival");
  expect(opener()).toBeNull();
  cleanup();
  await page("jonas");
  expect(opener()).toBeNull();
});

test("the usual link needs no change: open, make, copy, and only Done leads on, to the list with the new link", async () => {
  const written = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText: written }, configurable: true });
  await open();
  expect(opener()!.getAttribute("aria-label")).toBe("Invite links, 2 open");
  expect(rows()).toEqual(["Players ask first5 days left, 4 of 5 places free, by mira", "Pinned in the forumPlayers ask with a note. No end, 12 players used it, by admin"]);
  const make = vi.spyOn(api, "makeLink");
  fireEvent.click(button("Make link"));
  const field = await waitFor(() => inside().getByLabelText<HTMLInputElement>("Address"), { timeout: 3000 });
  expect(make).toHaveBeenCalledExactlyOnceWith("survival", { lasts: 7 * 86_400_000, uses: 1, direct: false, name: "", note: "optional" });
  expect(field.value).toMatch(/^http:\/\/localhost.*\/join\/[0-9a-f]{32}$/);
  expect(document.activeElement).toBe(field);
  inside().getByText("Copy it now, it is not shown again. You can end it under Open links.");
  await leaveAlone();
  fireEvent.click(button("Copy link"));
  await waitFor(() => expect(written).toHaveBeenCalledWith(field.value));
  const token = field.value.split("/").at(-1)!;
  expect(getToasts().map(({ message }) => message).join()).not.toContain(token);
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href])).not.toContain(token);
  fireEvent.click(button("Done"));
  expect(inside().queryByLabelText("Address")).toBeNull();
  expect(document.body.innerHTML).not.toContain(token);
  expect(document.activeElement).toBe(inside().getByRole("heading", { name: "Open links 3" }));
  expect(rows()).toHaveLength(3);
  expect(rows()[0]).toBe("Players ask first7 days left, 1 of 1 place free, by mira");
  // The second click of a double click lands on what took its place.
  for (const name of ["Close", "Make link"]) fireEvent.click(button(name), { detail: 2 });
  await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
  expect(dialog()).not.toBeNull();
  expect([make.mock.calls.length, button("Make link").getAttribute("aria-busy")]).toEqual([1, null]);
  // Now it is an ordinary dialog again.
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await waitFor(() => expect(dialog()).toBeNull());
  expect(opener()!.getAttribute("aria-label")).toBe("Invite links, 3 open");
  fireEvent.click(opener()!);
  await waitFor(() => expect(document.activeElement).toBe(button("Make link")));
});

test("what is picked is sent, and a direct link says who gets in", async () => {
  await open();
  inside().getByText("You accept or decline each request.");
  fireEvent.click(inside().getByRole("radio", { name: "Joins at once" }));
  inside().getByText("Anyone who gets this link is on the whitelist right away, also when it is passed on.");
  fireEvent.click(inside().getByRole("radio", { name: "1 hour" }));
  const uses = inside().getByLabelText("For how many players", { selector: "input" });
  fireEvent.change(uses, { target: { value: "12" } });
  fireEvent.blur(uses);
  fireEvent.click(button("Make link"));
  await waitFor(() => expect(links()).toHaveLength(3), { timeout: 3000 });
  expect(links()[0]).toMatchObject({ direct: true, uses: 12, used: 0, by: "mira" });
  expect(links()[0].until! - links()[0].at).toBe(3_600_000);
});

test("making runs on its button once, stays open meanwhile, and a failure can be tried again", async () => {
  await open();
  const make = hold("makeLink");
  fireEvent.click(button("Make link"));
  fireEvent.click(button("Make link"));
  expect(make.spy).toHaveBeenCalledOnce();
  expect(button("Make link").getAttribute("aria-busy")).toBe("true");
  await leaveAlone();
  await make.fail();
  expect(getToasts().at(-1)).toMatchObject({ message: "The link was not made", actionLabel: "Try again" });
  expect([inside().queryByLabelText("Address"), links().length]).toEqual([null, 2]);
  await act(async () => getToasts().at(-1)!.action!());
  await make.pass(1);
  await waitFor(() => inside().getByLabelText("Address"), { timeout: 3000 });
});

test("a name is optional: it leads its row as plain text, how people get in moves below it, and End says it", async () => {
  await open();
  const field = inside().getByLabelText<HTMLInputElement>("Name, hidden from players");
  expect(document.getElementById(field.getAttribute("aria-describedby")!)!.textContent).toBe("Optional, for example where you post the link");
  expect(field.maxLength).toBe(40);
  const typed = "<b>Forum</b> $t(links.end) {{count}}";
  fireEvent.change(field, { target: { value: ` ${typed} ` } });
  const make = hold("makeLink");
  fireEvent.click(button("Make link"));
  await make.fail();
  expect(field.value.trim()).toBe(typed);
  // Try again shows what it sends, also after the dialog was closed.
  fireEvent.click(button("Close"));
  await waitFor(() => expect(dialog()).toBeNull());
  await act(async () => getToasts().at(-1)!.action!());
  expect(inside().getByLabelText<HTMLInputElement>("Name, hidden from players").value.trim()).toBe(typed);
  await make.pass(1);
  await waitFor(() => inside().getByLabelText("Address"), { timeout: 3000 });
  expect(links()[0].name).toBe(typed);
  fireEvent.click(button("Done"));
  expect(inside().getByLabelText<HTMLInputElement>("Name, hidden from players").value).toBe("");
  expect(rows()[0]).toBe(`${typed}Players ask first. 7 days left, 1 of 1 place free, by mira`);
  fireEvent.click(button(`End link: ${typed}`));
  await waitFor(() => expect(getToasts().at(-1)!.message.replace(/[\u2068\u2069]/g, "")).toBe(`The link ${typed} no longer works`), { timeout: 3000 });
});

test("forever has no limit of players, says what that means, and the number is back with another length", async () => {
  await open();
  const number = () => inside().queryByRole<HTMLInputElement>("spinbutton");
  const status = () => inside().getAllByRole("status").map((one) => one.textContent).join("");
  const pick = (name: string) => fireEvent.click(inside().getByRole("radio", { name }));
  expect(inside().getAllByRole("radio").map((one) => one.closest("label, button")?.textContent || one.textContent).at(-1)).toBe("Forever");
  fireEvent.change(number()!, { target: { value: "12" } });
  fireEvent.blur(number()!);
  pick("Forever");
  expect([number(), status()]).toEqual([null, "No limit. The link works until you end it under Open links."]);
  pick("Joins at once");
  expect(status()).toBe("No limit. Whoever gets the link, even much later, is on the whitelist for good. You can end it under Open links.");
  pick("1 day");
  expect([number()!.value, status()]).toEqual(["12", ""]);
  pick("Forever");
  const make = hold("makeLink");
  fireEvent.click(button("Make link"));
  await make.fail();
  expect(number()).toBeNull();
  await act(async () => getToasts().at(-1)!.action!());
  expect(make.spy).toHaveBeenLastCalledWith("survival", { name: "", lasts: null, uses: null, direct: true, note: "off" });
  pick("1 day");
  expect(number()!.value).toBe("12");
  await make.pass(1);
  await waitFor(() => inside().getByLabelText("Address"), { timeout: 3000 });
  fireEvent.click(button("Done"));
  expect(rows()[0]).toBe("Players join at onceNo end, not used yet, by mira");
});

test("one that ends can be for any number: the number makes room for a sentence, and is back without it", async () => {
  await open();
  const number = () => inside().queryByRole<HTMLInputElement>("spinbutton");
  const box = () => inside().queryByRole("checkbox", { name: "No limit" });
  const status = () => inside().getAllByRole("status").map((one) => one.textContent).join("");
  const pick = (name: string) => fireEvent.click(inside().getByRole("radio", { name }));
  expect([box()!.getAttribute("aria-checked"), status()]).toEqual(["false", ""]);
  // Typed and not left yet: the click on the box counts it.
  number()!.focus();
  fireEvent.change(number()!, { target: { value: "12" } });
  const region = inside().getAllByRole("status").at(-1);
  fireEvent.click(box()!);
  expect([number(), box()!.getAttribute("aria-checked"), status()]).toEqual([null, "true", "Anyone with the link can use it until it is over."]);
  expect(document.activeElement).toBe(box());
  // The same element all the time, or a screen reader stays silent.
  expect(inside().getAllByRole("status").at(-1)).toBe(region);
  pick("Joins at once");
  expect(status()).toBe("Whoever gets the link before it is over is on the whitelist for good.");
  pick("Forever");
  expect([number(), box(), status().slice(0, 9)]).toEqual([null, null, "No limit."]);
  pick("1 day");
  expect([number(), box()!.getAttribute("aria-checked")]).toEqual([null, "true"]);
  fireEvent.click(box()!);
  expect([number()!.value, status()]).toEqual(["12", ""]);

  const make = hold("makeLink");
  fireEvent.click(button("Make link"));
  await make.fail();
  expect(make.spy).toHaveBeenLastCalledWith("survival", { name: "", lasts: 86_400_000, uses: 12, direct: true, note: "off" });
  fireEvent.click(box()!);
  fireEvent.click(button("Make link"));
  await make.fail(1);
  // Try again shows and sends the same.
  await act(async () => getToasts().at(-1)!.action!());
  expect([number(), box()!.getAttribute("aria-checked")]).toEqual([null, "true"]);
  expect(make.spy.mock.calls.slice(1)).toEqual(Array(2).fill(["survival", { name: "", lasts: 86_400_000, uses: null, direct: true, note: "off" }]));
  await make.pass(2);
  await waitFor(() => inside().getByLabelText("Address"), { timeout: 3000 });
  fireEvent.click(button("Done"));
  expect(rows()[0]).toBe("Players join at once1 day left, not used yet, by mira");
  // The next one starts over.
  expect([number()!.value, box()!.getAttribute("aria-checked")]).toEqual(["1", "false"]);
});

test("a typed number counts when another length is picked, also where a click leaves the focus in it", async () => {
  await open();
  const number = () => inside().queryByRole<HTMLInputElement>("spinbutton");
  for (const [typed, length] of [["12", "Forever"], ["13", "1 hour"]]) {
    number()!.focus();
    fireEvent.change(number()!, { target: { value: typed } });
    fireEvent.click(inside().getByRole("radio", { name: length }));
    expect(document.activeElement).toBe(inside().getByRole("radio", { name: length }));
    fireEvent.click(inside().getByRole("radio", { name: "1 day" }));
    expect(number()!.value).toBe(typed);
  }
});

test("the box says what it is about, and Tab reaches it before the number below it", async () => {
  await open();
  const group = within(inside().getByRole("group", { name: "For how many players" }));
  const [box, number] = [group.getByRole("checkbox", { name: "No limit" }), group.getByRole("spinbutton", { name: "For how many players" })];
  expect(box.compareDocumentPosition(number) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("without an end no number is sent, whatever the box said before", async () => {
  await open();
  const make = hold("makeLink");
  for (const [i, ticks] of [0, 1, 1].entries()) {
    fireEvent.click(inside().getByRole("radio", { name: "1 day" }));
    if (ticks) fireEvent.click(inside().getByRole("checkbox", { name: "No limit" }));
    fireEvent.click(inside().getByRole("radio", { name: "Forever" }));
    fireEvent.click(button("Make link"));
    await make.fail(i);
  }
  expect(make.spy.mock.calls).toEqual(Array(3).fill(["survival", expect.objectContaining({ lasts: null, uses: null })]));
});

test("the row of one that ends without a limit says when, and how many used it", async () => {
  await open();
  let made = { address: "" };
  await act(async () => void (made = await api.makeLink("survival", { name: "", lasts: 86_400_000, uses: null, direct: false, note: "optional" })));
  const said = () => document.getElementById(inside().getAllByRole("button", { name: "End link: Players ask first" })[0].getAttribute("aria-describedby")!)!.textContent;
  for (const [player, words] of [["", "not used yet"], ["Waldkauz", "1 player used it"], ["Zugvogel", "2 players used it"]]) {
    if (player) await act(async () => void (await api.requestJoin(made.address.split("/").at(-1)!, player, "")));
    expect([rows()[0], said()]).toEqual([`Players ask first1 day left, ${words}, by mira`, `1 day left, ${words}, by mira`]);
  }
});

test("only what nobody can see is no name, and what turns the text around it is left out", async () => {
  await open();
  for (const [typed, name] of [["  \u200b ", ""], ["\u3164", ""], [" \u2069\u202eForum", "Forum"]]) {
    const before = links().length;
    fireEvent.change(inside().getByLabelText("Name, hidden from players"), { target: { value: typed } });
    fireEvent.click(button("Make link"));
    await waitFor(() => inside().getByLabelText("Address"), { timeout: 3000 });
    expect([links().length, links()[0].name]).toEqual([before + 1, name]);
    fireEvent.click(button("Done"));
  }
});

test("ending shows that it runs, the row leaves with the answer and the focus goes to the list", async () => {
  await open();
  const ended = hold("endLink");
  const end = button("End link: Players ask first");
  expect(document.getElementById(end.getAttribute("aria-describedby")!)!.textContent).toBe("5 days left, 4 of 5 places free, by mira");
  end.focus();
  fireEvent.click(end);
  fireEvent.click(end);
  expect([ended.spy.mock.calls.length, end.getAttribute("aria-busy"), rows().length]).toEqual([1, "true", 2]);
  await ended.fail();
  expect(getToasts().at(-1)!.message).toBe("The link was not ended");
  expect(rows()).toHaveLength(2);
  fireEvent.click(end);
  await ended.pass(1);
  await waitFor(() => expect(rows()).toHaveLength(1), { timeout: 3000 });
  await waitFor(() => expect(getToasts().at(-1)!.message).toBe("The link no longer works"));
  expect(document.activeElement?.textContent).toBe("Open links 1");
  fireEvent.click(button("End link: Pinned in the forum"));
  await ended.pass(2);
  await inside().findByText("No link is open.", undefined, { timeout: 3000 });
  inside().getByRole("heading", { name: "Open links" });
  expect(opener()!.getAttribute("aria-label")).toBe("Invite links");
});

test("at 20 the form says so and makes none, and one that ends elsewhere leaves the dialog", async () => {
  dev!.triggers.linksFull.run(dev!.servers()[0]);
  await open();
  expect(rows()).toHaveLength(20);
  inside().getByText("20 links are open, that is the most. End one to make another.");
  const make = vi.spyOn(api, "makeLink");
  expect(button("Make link").getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(button("Make link"));
  expect(make).not.toHaveBeenCalled();
  await act(async () => dev!.triggers.linkEnds.run(dev!.servers()[0]));
  expect(rows()).toHaveLength(19);
  expect(button("Make link").getAttribute("aria-disabled")).toBeNull();
});

test("the new link ended elsewhere: its address says so", async () => {
  await open();
  fireEvent.click(button("Make link"));
  await waitFor(() => inside().getByLabelText("Address"), { timeout: 3000 });
  await act(async () => void (await api.endLink("survival", links()[0].id)));
  await inside().findByText("This link no longer works.");
});

test("links switched off: the button and an open dialog are gone at once, and back when they are on", async () => {
  await open();
  await act(async () => dev!.triggers.linksOff.run(dev!.servers()[0]));
  await waitFor(() => expect(dialog()).toBeNull());
  expect(opener()).toBeNull();
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Players"));
  await act(async () => dev!.triggers.linksOff.run(dev!.servers()[0]));
  expect([opener() !== null, dialog()]).toEqual([true, null]);
});

test("whoever loses the right loses the open dialog", async () => {
  await open();
  await act(async () => setSession({ status: "signedIn", confirmedFor: 0, account: { id: "a2", name: "mira", admin: false, servers: { survival: "helper" }, ownPassword: true } }));
  await waitFor(() => expect(dialog()).toBeNull());
  expect(opener()).toBeNull();
});

const noteBox = () => inside().queryByRole("combobox", { name: "Note from players" });
function pickNote(name: string) {
  fireEvent.click(noteBox()!);
  fireEvent.click(screen.getByRole("option", { name }));
}
async function made() {
  fireEvent.click(button("Make link"));
  await waitFor(() => inside().getByLabelText("Address"), { timeout: 3000 });
  fireEvent.click(button("Done"));
  return links()[0];
}

test("a moderator's form starts with the server's value, and each link can have another", async () => {
  dev!.askNote("survival", "required");
  await open();
  expect(noteBox()!.textContent).toBe("Required");
  expect((await made()).note).toBe("required");
  expect(rows()[0]).toBe("Players ask with a note7 days left, 1 of 1 place free, by mira");
  pickNote("Off");
  expect((await made()).note).toBe("off");
  expect(rows()[0]).toBe("Players ask first7 days left, 1 of 1 place free, by mira");
  // The next one starts over.
  expect(noteBox()!.textContent).toBe("Required");
});

test("a link that joins at once has no note, what was picked is back with the other kind", async () => {
  await open();
  pickNote("Required");
  fireEvent.click(inside().getByRole("radio", { name: "Joins at once" }));
  expect(noteBox()).toBeNull();
  const make = hold("makeLink");
  fireEvent.click(button("Make link"));
  expect(make.spy).toHaveBeenLastCalledWith("survival", expect.objectContaining({ direct: true, note: "off" }));
  await make.fail();
  fireEvent.click(inside().getByRole("radio", { name: "Asks first" }));
  expect(noteBox()!.textContent).toBe("Required");
});
