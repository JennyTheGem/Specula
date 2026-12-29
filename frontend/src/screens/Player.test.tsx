import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import { toast } from "../components/beyond/primitives/toast";
import { showDev } from "../dev/open";
import i18n from "../i18n";
import { applyEvent, useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("scrollTo", () => {});
  // Nobody comes or goes on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  await i18n.changeLanguage("en");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  dev!.setAnswers({ fail: false, slow: false });
  showDev(false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (as: string, path: string) => {
  useStore.setState({ session: null });
  localStorage.setItem("specula-sample-session", as);
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [`/servers/survival${path}`] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return router;
};
const title = (name: string) => screen.findByRole("heading", { level: 1, name });
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
const fact = (name: string) => screen.getByText(name, { selector: "dt" }).nextElementSibling!.textContent;

test("a click on a player opens their page with the focus on the title, and back", async () => {
  const router = open("admin", "/players");
  const list = within((await screen.findByRole("heading", { name: "Whitelist" })).closest("section")!);
  fireEvent.click(list.getByRole("link", { name: "Kupferkessel" }));
  const heading = await title("Kupferkessel");
  expect(router.state.location.pathname).toBe("/servers/survival/players/Kupferkessel");
  await waitFor(() => expect(document.activeElement).toBe(heading));
  fireEvent.click(button("Back"));
  await screen.findByRole("heading", { level: 1, name: "Players" });
  expect(document.activeElement?.tagName).toBe("MAIN");
});

test("back goes to where the person came from, and to the players from a bare address", async () => {
  const router = open("admin", "");
  const list = within((await screen.findByRole("heading", { name: "Whitelist" })).closest("section")!);
  fireEvent.click(list.getByRole("link", { name: "Kupferkessel" }));
  await title("Kupferkessel");
  fireEvent.click(button("Back"));
  await waitFor(() => expect(router.state.location.pathname).toBe("/servers/survival"));
  cleanup();
  const bare = open("admin", "/players/Kupferkessel");
  await title("Kupferkessel");
  fireEvent.click(button("Back"));
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Players"));
  expect(bare.state.location.pathname).toBe("/servers/survival/players");
});

test("the browser's back with the ban question open bans nobody, and the focus goes to the page", async () => {
  const router = open("admin", "/players");
  const list = within((await screen.findByRole("heading", { name: "Playing now" })).closest("section")!);
  fireEvent.click(list.getByRole("link", { name: "Kupferkessel" }));
  await title("Kupferkessel");
  button("Ban").focus();
  fireEvent.click(button("Ban"));
  const field = within(await screen.findByRole("alertdialog")).getByLabelText("Reason, shown to the player (optional)");
  await waitFor(() => expect(document.activeElement).toBe(field));
  await act(() => router.navigate(-1));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await waitFor(() => expect(document.activeElement?.tagName).toBe("MAIN"));
  expect(useStore.getState().servers[0].banned.map((b) => b.player)).not.toContain("Kupferkessel");
});

test("each list and its menu lead there, a note still opens on its own", async () => {
  const router = open("admin", "/players");
  for (const [pane, name] of [["Playing now", "Mossfox"], ["Wants to join", "redstone_rike"], ["Banned", "xX_griefer_Xx"]]) {
    const list = within((await screen.findByRole("heading", { name: pane })).closest("section")!);
    expect(list.getByRole("link", { name }).getAttribute("href")).toBe(`/servers/survival/players/${name}`);
  }
  const note = screen.getByRole("button", { name: /Mossfox knows me/ });
  expect(note.closest("a")).toBeNull();
  fireEvent.click(note);
  await screen.findByText("Note from redstone_rike");
  expect(router.state.location.pathname).toBe("/servers/survival/players");
  fireEvent.contextMenu(screen.getByRole("link", { name: "redstone_rike" }));
  const [first] = await screen.findAllByRole("menuitem");
  expect(first.textContent).toBe("Open player");
  fireEvent.click(first);
  await title("redstone_rike");
});

test("the page follows what happens: kicked, banned, unbanned", async () => {
  open("mira", "/players/mossfox");
  await title("Mossfox");
  expect(screen.getByText(/Online, joined/)).toBeTruthy();
  expect(button("Kick").getAttribute("aria-disabled")).toBeNull();
  await act(async () => dev!.triggers.leave.run(dev!.servers()[0]));
  await screen.findByText(/Last seen/);
  expect(button("Kick").getAttribute("aria-disabled")).toBe("true");

  button("Ban").focus();
  fireEvent.click(button("Ban"));
  const ask = within(await screen.findByRole("alertdialog"));
  fireEvent.change(ask.getByLabelText("Reason, shown to the player (optional)"), { target: { value: "Took the boat" } });
  fireEvent.click(ask.getByRole("button", { name: "Ban" }));
  await screen.findByRole("heading", { level: 3, name: "Banned" });
  screen.getByText("Took the boat");
  await waitFor(() => expect(document.activeElement).toBe(button("Unban")));
  expect(fact("Whitelist")).toBe("Not on it");
  expect(button("Add to whitelist").getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(button("Unban"));
  await screen.findByText(/Lifted/);
  expect(button("Add to whitelist").getAttribute("aria-disabled")).toBeNull();
});

test("a double click takes a player off the whitelist, and does not press the button that takes its place", async () => {
  open("mira", "/players/Kupferkessel");
  await title("Kupferkessel");
  const add = vi.spyOn(api, "allow");
  const press = (name: string, detail: number) => act(async () => void fireEvent.click(button(name), { detail }));
  await press("Remove from whitelist", 1);
  await press("Add to whitelist", 2);
  expect(add).not.toHaveBeenCalled();
  expect(fact("Whitelist")).toBe("Not on it");
  await press("Add to whitelist", 1);
  expect(add).toHaveBeenCalledTimes(1);
});

test("the chart is a table for those who cannot see it, with the days without play", async () => {
  open("admin", "/players/TinkerTom");
  await title("TinkerTom");
  expect(fact("Discord name")).toBe("Not known");
  const table = screen.getByRole("table", { name: "Playtime per day" });
  expect(within(table).getAllByRole("row")).toHaveLength(15);
  expect(within(table).getAllByText("Not played").length).toBeGreaterThan(0);
});

test("a helper sees no whitelist, bans, Discord name or actions", async () => {
  open("jonas", "/players/Mossfox");
  await title("Mossfox");
  expect(fact("First seen")).toMatch(/\d{4}/);
  for (const name of ["Kick", "Ban", "Remove from whitelist"]) expect(screen.queryByRole("button", { name })).toBeNull();
  for (const text of ["Discord name", "On the whitelist since", "Kicks and bans"]) expect(screen.queryByText(text)).toBeNull();
  await act(async () => dev!.triggers.leave.run(dev!.servers()[0]));
  await title("Nothing left to show about Mossfox");
  screen.getByText("You can see players who are online or want to join.");
});

test("no playtime in the last days: said once, without a time", async () => {
  open("admin", "/players/Birkenrinde");
  await title("Birkenrinde");
  vi.spyOn(Date, "now").mockReturnValue(Date.now());
  await act(async () => dev!.triggers.join.run(dev!.servers()[0]));
  await screen.findByText("Not played in the last 14 days.");
  expect(screen.queryByText(/in the last 14 days$/)).toBeNull();
});

test("a request says who sent it", async () => {
  open("admin", "/players/redstone_rike");
  await title("redstone_rike");
  const pane = screen.getByRole("heading", { name: "Wants to join" }).closest("section")!;
  expect(pane.textContent).toContain("@rike.k, 5 hours ago");
});

test("someone who only asked: says so, and answering works here", async () => {
  open("jonas", "/players/Haselmaus");
  await title("Haselmaus");
  screen.getByText("Never joined");
  fireEvent.click(button("Accept"));
  // For a helper there is nothing left to see.
  await title("Nothing left to show about Haselmaus");
});

test("an unknown name, and an answer that does not come", async () => {
  const router = open("admin", "/players/constructor");
  await title("Nobody by that name was here");
  expect(screen.getByRole("link", { name: "All players" })).toBeTruthy();
  dev!.setAnswers({ fail: true });
  await act(() => router.navigate("/servers/survival/players/Mossfox"));
  await screen.findByText(/could not be loaded/);
  await vi.waitFor(() => expect(document.title).toBe("Mossfox - Survival - Specula"));
  dev!.setAnswers({ fail: false });
  button("Try again").focus();
  fireEvent.click(button("Try again"));
  await screen.findByText(/Online, joined/);
  expect(document.activeElement?.textContent).toBe("Mossfox");
});

test("the dev tools open an unknown player, also on a server this account cannot see", async () => {
  const router = open("mira", "/players");
  await act(() => router.navigate("/servers/modded"));
  showDev(true);
  fireEvent.click(await screen.findByRole("tab", { name: "Pages" }));
  fireEvent.click(within(screen.getByRole("group", { name: "Not found" })).getByRole("button", { name: "Player" }));
  await title("Nobody by that name was here");
  expect(router.state.location.pathname).toBe("/servers/modded/players/Nobody");
});

/** The next call of this action waits, true makes it fail. */
function hold(key: "answerRequest" | "allow" | "unban" | "ban") {
  const real = api[key] as (...args: unknown[]) => Promise<void>;
  let settle!: (fail: boolean) => void;
  vi.spyOn(api, key).mockImplementation((async (...args: unknown[]) => {
    if (await new Promise<boolean>((resolve) => (settle = resolve))) throw new Error("no");
    return real(...args);
  }) as never);
  return (fail: boolean) => act(async () => settle(fail));
}
const listed = () => screen.getByText("On the whitelist since", { selector: "dt" }).nextElementSibling!.textContent;

test("accepted here: the page says at once since when and by whom, also until it is loaded again", async () => {
  open("mira", "/players/redstone_rike");
  await title("redstone_rike");
  const settle = hold("answerRequest");
  button("Accept").focus();
  fireEvent.click(button("Accept"));
  expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  expect(listed()).toMatch(/\d{4}, by mira$/);
  button("Remove from whitelist");
  await waitFor(() => expect(document.activeElement?.textContent).toBe("redstone_rike"));
  // The backend tells about it, but the page's own answer takes longer.
  let answer!: () => void;
  const load = api.player;
  const loads = vi.spyOn(api, "player").mockImplementation(async (...args) => {
    await new Promise<void>((resolve) => (answer = resolve));
    return load(...args);
  });
  await settle(false);
  expect(loads).toHaveBeenCalledTimes(1);
  expect(listed()).toMatch(/by mira$/);
  await act(async () => answer());
  expect(listed()).toMatch(/by mira$/);
});

test("someone who came by a direct link: the page says whose it was", async () => {
  await api.requestJoin(dev!.link("direct", "survival"), "Waldkauz", "");
  open("mira", "/players/Waldkauz");
  await title("Waldkauz");
  expect(listed()).toMatch(/, with a link from owner$/);
});

test("two who ask under one name each have their part, a double click answers only one, and the focus stays on the page", async () => {
  open("jonas", "/players/moosbart");
  await title("Moosbart");
  expect(screen.getByText(/^From a link/)).toBeTruthy();
  expect(screen.queryByText("Discord name", { selector: "dt" })).toBeNull();
  const server = dev!.servers()[0];
  await act(async () => dev!.triggers.requestLink.run({ ...server, requests: [{ id: "twin", name: "Moosbart", discord: "moos.b", at: Date.now() }, ...server.requests] }));
  expect(screen.getAllByRole("heading", { name: "Wants to join" })).toHaveLength(2);
  await waitFor(() => expect(fact("Discord name")).toContain("@moos.b"));
  const decline = () => screen.getAllByRole("button", { name: "Decline" });
  decline()[0].focus();
  await act(async () => void fireEvent.click(decline()[0], { detail: 1 }));
  await act(async () => void fireEvent.click(decline()[0], { detail: 2 }));
  expect(screen.getAllByRole("heading", { name: "Wants to join" })).toHaveLength(1);
  screen.getByText(/^From a link/);
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Moosbart"));
});

test("a failed accept brings the request back, the whitelist says no again", async () => {
  open("admin", "/players/redstone_rike");
  await title("redstone_rike");
  const settle = hold("answerRequest");
  fireEvent.click(button("Accept"));
  expect(screen.queryByRole("heading", { name: "Wants to join" })).toBeNull();
  await settle(true);
  expect(button("Accept")).toBeTruthy();
  expect(fact("Whitelist")).toBe("Not on it");
});

test("unbanned here: head, history and buttons say so before the answer", async () => {
  open("mira", "/players/xX_griefer_Xx");
  await title("xX_griefer_Xx");
  const settle = hold("unban");
  fireEvent.click(button("Unban"));
  expect(screen.getByText(/^Lifted/).textContent).toMatch(/by mira$/);
  button("Ban");
  await settle(true);
  expect(screen.queryByText(/^Lifted/)).toBeNull();
  button("Unban");
});

test("a ban runs on its button, the others wait once it takes longer", async () => {
  open("admin", "/players/Kupferkessel");
  await title("Kupferkessel");
  const settle = hold("ban");
  fireEvent.click(button("Ban"));
  const ask = within(await screen.findByRole("alertdialog"));
  await act(async () => void fireEvent.click(ask.getByRole("button", { name: "Ban" })));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(button("Ban").getAttribute("aria-busy")).toBe("true");
  await waitFor(() => expect(button("Remove from whitelist").getAttribute("aria-disabled")).toBe("true"));
  expect(button("Kick").getAttribute("aria-disabled")).toBe("true");
  await settle(true);
  expect(button("Ban").getAttribute("aria-busy")).toBeNull();
  expect(button("Kick").getAttribute("aria-disabled")).toBeNull();
});

test("while it loads the page has its shapes, for a helper without the parts they do not get", async () => {
  for (const [as, acts] of [["admin", 1], ["jonas", 0]] as const) {
    vi.spyOn(api, "player").mockReturnValue(new Promise(() => {}));
    open(as, "/players/Mossfox");
    await screen.findByRole("status", { name: "Loading the player" });
    const page = document.querySelector(".playerPage")!;
    expect(page.querySelectorAll(".playerActs")).toHaveLength(acts);
    expect(page.textContent).toContain("Total playtime");
    expect(page.textContent!.includes("Kicks and bans")).toBe(acts === 1);
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    cleanup();
  }
});

test("a later answer that does not come: what is there stays, says from when it is, and can be tried again", async () => {
  open("admin", "/players/Kupferkessel");
  await title("Kupferkessel");
  await screen.findByRole("heading", { name: "Playtime per day" });
  dev!.setAnswers({ fail: true });
  const server = useStore.getState().real.find(({ id }) => id === "survival")!;
  act(() => applyEvent({ type: "server", server: { ...server, whitelist: server.whitelist.filter((name) => name !== "Kupferkessel") } }));
  await screen.findByText(/^Specula cannot be reached. This is from/);
  title("Kupferkessel");
  dev!.setAnswers({ fail: false });
  button("Try again").focus();
  fireEvent.click(button("Try again"));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
  expect(document.activeElement?.textContent).toBe("Kupferkessel");
});
