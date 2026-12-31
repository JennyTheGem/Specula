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
const opener = () => screen.queryByRole("button", { name: "Invite links" });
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

test("the usual link needs no change: open, make, copy, and only Done closes it", async () => {
  const written = vi.fn(async (_text: string) => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText: written }, configurable: true });
  await open();
  expect(rows()).toEqual(["Players ask first5 days left, 4 of 5 places free, by mira"]);
  const make = vi.spyOn(api, "makeLink");
  fireEvent.click(button("Make link"));
  const field = await waitFor(() => inside().getByLabelText<HTMLInputElement>("Address"), { timeout: 3000 });
  expect(make).toHaveBeenCalledExactlyOnceWith("survival", { lasts: 7 * 86_400_000, uses: 1, direct: false, name: "" });
  expect(field.value).toMatch(/^http:\/\/localhost.*\/join\/[0-9a-f]{32}$/);
  expect(document.activeElement).toBe(field);
  inside().getByText("Copy it now, it is not shown again.");
  await leaveAlone();
  fireEvent.click(button("Copy link"));
  await waitFor(() => expect(written).toHaveBeenCalledWith(field.value));
  const token = field.value.split("/").at(-1)!;
  expect(getToasts().map(({ message }) => message).join()).not.toContain(token);
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href])).not.toContain(token);
  fireEvent.click(button("Done"));
  await waitFor(() => expect(dialog()).toBeNull());
  fireEvent.click(opener()!);
  expect(inside().queryByLabelText("Address")).toBeNull();
  expect(rows()).toHaveLength(2);
});

test("what is picked is sent, and a direct link says who gets in", async () => {
  await open();
  inside().getByText("You accept or decline each request.");
  fireEvent.click(inside().getByRole("radio", { name: "Joins at once" }));
  inside().getByText("Anyone who gets this link is on the whitelist right away, also when it is passed on.");
  fireEvent.click(inside().getByRole("radio", { name: "1 hour" }));
  const uses = inside().getByLabelText("For how many players");
  fireEvent.change(uses, { target: { value: "12" } });
  fireEvent.blur(uses);
  fireEvent.click(button("Make link"));
  await waitFor(() => expect(links()).toHaveLength(2), { timeout: 3000 });
  expect(links()[0]).toMatchObject({ direct: true, uses: 12, used: 0, by: "mira" });
  expect(links()[0].until - links()[0].at).toBe(3_600_000);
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
  expect([inside().queryByLabelText("Address"), links().length]).toEqual([null, 1]);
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
  await waitFor(() => expect(dialog()).toBeNull());
  fireEvent.click(opener()!);
  expect(inside().getByLabelText<HTMLInputElement>("Name, hidden from players").value).toBe("");
  expect(rows()[0]).toBe(`${typed}Players ask first. 7 days left, 1 of 1 place free, by mira`);
  fireEvent.click(button(`End link: ${typed}`));
  await waitFor(() => expect(getToasts().at(-1)!.message.replace(/[\u2068\u2069]/g, "")).toBe(`The link ${typed} no longer works`), { timeout: 3000 });
});

test("only spaces are no name", async () => {
  await open();
  fireEvent.change(inside().getByLabelText("Name, hidden from players"), { target: { value: "   " } });
  fireEvent.click(button("Make link"));
  await waitFor(() => expect(links()).toHaveLength(2), { timeout: 3000 });
  expect(links()[0].name).toBe("");
});

test("ending shows that it runs, the row leaves with the answer and the focus goes to the list", async () => {
  await open();
  const ended = hold("endLink");
  const end = button("End link: Players ask first");
  expect(document.getElementById(end.getAttribute("aria-describedby")!)!.textContent).toBe("5 days left, 4 of 5 places free, by mira");
  end.focus();
  fireEvent.click(end);
  fireEvent.click(end);
  expect([ended.spy.mock.calls.length, end.getAttribute("aria-busy"), rows().length]).toEqual([1, "true", 1]);
  await ended.fail();
  expect(getToasts().at(-1)!.message).toBe("The link was not ended");
  expect(rows()).toHaveLength(1);
  fireEvent.click(end);
  await ended.pass(1);
  await inside().findByText("No link is open.", undefined, { timeout: 3000 });
  await waitFor(() => expect(getToasts().at(-1)!.message).toBe("The link no longer works"));
  expect(document.activeElement?.textContent).toBe("Open links");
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
