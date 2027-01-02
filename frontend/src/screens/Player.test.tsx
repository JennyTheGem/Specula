import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev, NotBuiltError } from "../api";
import App from "../App";
import { toast } from "../components/beyond/primitives/toast";
import { showDev } from "../dev/open";
import i18n from "../i18n";
import { accountId, applyEvent, useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("scrollTo", () => {});
  // Nobody comes or goes on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  await i18n.changeLanguage("en");
  dev!.reset();
  // So that a test alone can ask the sample before it opens a page.
  localStorage.setItem("specula-sample-session", "admin");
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

test("under a name from before the page asks again when the player leaves", async () => {
  const player = (await api.player("survival", "Mossfox"))!;
  const asked = vi.spyOn(api, "player").mockResolvedValue(player);
  open("mira", "/players/OldFox");
  await title("Mossfox");
  // Once more, now that the name of today is known.
  await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
  await act(async () => dev!.triggers.leave.run(dev!.servers()[0]));
  await waitFor(() => expect(asked).toHaveBeenCalledTimes(3));
});

test("under a name from before the request with the new one is there", async () => {
  vi.spyOn(api, "player").mockResolvedValue(await api.player("survival", "redstone_rike"));
  open("mira", "/players/OldRike");
  await title("redstone_rike");
  await screen.findByRole("button", { name: "Accept" });
});

test("what a list calls them counts: under another name it is them, and someone else with theirs is not", async () => {
  const player = (await api.player("survival", "Kupferkessel"))!;
  const asked = vi.spyOn(api, "player").mockResolvedValue({ ...player, name: "Berta", as: { whitelist: "Kupferkessel", banned: "xX_griefer_Xx" } });
  const [unban, disallow, ban, allow] = [vi.spyOn(api, "unban"), vi.spyOn(api, "disallow"), vi.spyOn(api, "ban").mockResolvedValue(), vi.spyOn(api, "allow").mockResolvedValue()];
  const head = () => document.querySelector(".playerHead .bad")?.textContent;
  open("mira", "/players/Berta");
  await title("Berta");
  expect(head()).toMatch(/^Banned/);
  expect(listed()).toMatch(/\d{4}/);
  fireEvent.click(button("Unban"));
  expect(head()).toBeUndefined();
  await screen.findByText(/^Berta is no longer banned/);
  fireEvent.click(button("Remove from whitelist"));
  expect(fact("Whitelist")).toBe("Not on it");
  expect([unban.mock.calls, disallow.mock.calls]).toEqual([[["survival", "xX_griefer_Xx"]], [["survival", "Kupferkessel"]]]);
  cleanup();

  dev!.reset();
  asked.mockResolvedValue({ ...player, name: "xX_griefer_Xx", as: { banned: null } });
  open("mira", "/players/xX_griefer_Xx");
  await title("xX_griefer_Xx");
  expect(head()).toBeUndefined();
  await act(async () => void fireEvent.click(button("Add to whitelist")));
  expect(allow).toHaveBeenCalledWith("survival", "xX_griefer_Xx", false, true);
  fireEvent.click(button("Ban"));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Ban" }));
  await waitFor(() => expect(ban).toHaveBeenCalledWith("survival", "xX_griefer_Xx", "", null, null, true));
});

test("with someone else on the lists under this name nothing counts as done that failed, and their person in Discord is not offered", async () => {
  const player = (await api.player("survival", "Kupferkessel"))!;
  const asked = vi.spyOn(api, "player").mockResolvedValue({ ...player, name: "Mossfox", discord: null, as: { whitelist: null } });
  const allow = vi.spyOn(api, "allow").mockRejectedValue(new ApiError("mojangDown"));
  vi.spyOn(api, "ban").mockRejectedValue(new ApiError("late"));
  open("mira", "/players/Mossfox");
  await title("Mossfox");
  fireEvent.click(button("Add to whitelist"));
  await screen.findByText(/^Mossfox was not added to the whitelist/);
  expect(allow).toHaveBeenCalledTimes(1);
  cleanup();

  dev!.reset();
  toast.clear();
  const [theirs] = dev!.servers()[0].banned;
  asked.mockResolvedValue({ ...player, name: theirs.player, as: { banned: null } });
  open("mira", `/players/${theirs.player}`);
  await title(theirs.player);
  applyEvent({ type: "server", server: { ...dev!.servers()[0], banned: [{ ...theirs, until: null }] } });
  fireEvent.click(button("Ban"));
  const question = within(await screen.findByRole("alertdialog"));
  expect(question.queryByRole("checkbox")).toBeNull();
  fireEvent.click(question.getByRole("button", { name: "Ban" }));
  await screen.findByText(/^No answer about xX_griefer_Xx/);
});

test("during maintenance the question says when an operator under another name would be locked out", async () => {
  const player = (await api.player("survival", "Kupferkessel"))!;
  const [operator] = dev!.servers()[0].operators;
  const rules = { players: [] as string[], message: "", always: { operators: true, admins: false }, operators: [operator], admins: [], language: "en" as const };
  vi.spyOn(api, "player").mockResolvedValue({ ...player, name: "Berta", as: { operators: operator } });
  const asked = vi.spyOn(api, "maintenance").mockResolvedValue(rules);
  dev!.triggers.maintenance.run(dev!.servers()[0]);
  open("admin", "/players/Berta");
  await title("Berta");
  const warns = async () => {
    fireEvent.click(button("Take operator away"));
    const question = await screen.findByRole("alertdialog");
    const text = question.textContent;
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    return text!.includes("During maintenance Berta then no longer gets in");
  };
  expect(await warns()).toBe(true);
  asked.mockResolvedValue({ ...rules, players: ["Berta"] });
  expect(await warns()).toBe(false);
});

test("an operator under another name is taken away by that one, and the question has the name of the page", async () => {
  const player = (await api.player("survival", "Kupferkessel"))!;
  const [operator] = dev!.servers()[0].operators;
  const asked = vi.spyOn(api, "player").mockResolvedValue({ ...player, name: "Berta", as: { operators: operator } });
  const deop = vi.spyOn(api, "deop");
  open("admin", "/players/Berta");
  await title("Berta");
  fireEvent.click(button("Take operator away"));
  fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Take operator away from Berta?" })).getByRole("button", { name: "Take away" }));
  await waitFor(() => expect(deop).toHaveBeenCalledWith("survival", operator));
  cleanup();
  dev!.reset();
  asked.mockResolvedValue({ ...player, name: operator, as: { operators: null } });
  open("admin", `/players/${operator}`);
  await title(operator);
  expect(screen.queryByRole("button", { name: "Take operator away" })).toBeNull();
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

test("what nobody knows is left out: numbers without a file of Minecraft, and how an old ban ended", async () => {
  const player = (await api.player("survival", "Kupferkessel"))!;
  const ban = { action: "ban", at: Date.now(), by: "mira", reason: "" } as const;
  vi.spyOn(api, "player").mockResolvedValue({ ...player, played: { ...player.played!, deaths: null, mobs: null, blocks: null, distance: null }, marks: [{ ...ban, until: null, lifted: null }, { ...ban, at: 1 }] });
  open("admin", "/players/Kupferkessel");
  await title("Kupferkessel");
  const facts = screen.getByRole("heading", { name: "Stats" }).closest("section")!.querySelectorAll("dt");
  expect([...facts].map((one) => one.textContent)).toEqual(["Total playtime", "Visits"]);
  const marks = [...screen.getByRole("heading", { name: "Kicks and bans" }).closest("section")!.querySelectorAll("li")].map((one) => one.querySelectorAll(".meta").length);
  expect(marks).toEqual([2, 1]);
});

test("someone who was not there since visits are noted: no number that nobody counted, and no day without play", async () => {
  const player = (await api.player("survival", "Kupferkessel"))!;
  const played = { ...player.played!, playtime: null, visits: null, deaths: null, mobs: null, blocks: null, distance: null };
  const asked = vi.spyOn(api, "player").mockResolvedValue({ ...player, played });
  open("admin", "/players/Kupferkessel");
  await title("Kupferkessel");
  const stats = () => screen.getByRole("heading", { name: "Stats" }).closest("section")!;
  expect(stats().textContent).toBe("StatsPlaytime and stats start with the next visit.");
  expect(screen.queryByRole("heading", { name: "Playtime per day" })).toBeNull();
  cleanup();
  asked.mockResolvedValue({ ...player, played: { ...played, playtime: 7_200_000, deaths: 2 } });
  open("admin", "/players/Kupferkessel");
  await title("Kupferkessel");
  expect([...stats().querySelectorAll("dt")].map((one) => one.textContent)).toEqual(["Total playtime", "Deaths"]);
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
  screen.getByText("No visit known");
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

const signedInAt = (typedAt: number) => JSON.stringify({ name: "admin", admin: true, typedAt });
const FORGET = "Forget this player";
/** Answers the question with yes, and with a password when it asks for one. */
const sayYes = async (password?: string) => {
  const dialog = within(await screen.findByRole("alertdialog"));
  if (password) fireEvent.change(dialog.getByLabelText("Your password"), { target: { value: password } });
  fireEvent.click(dialog.getByRole("button", { name: "Forget" }));
};
/** On Survival, where everyone before them on the whitelist comes in too. */
const joins = (name: string) => {
  const survival = () => dev!.servers()[0];
  for (let i = 0; i < 20 && !survival().online.some((p) => p.name === name); i++) dev!.triggers.join.run(survival());
  expect(survival().online.map((p) => p.name)).toContain(name);
};
const inList = async () => {
  const title = await screen.findByRole("heading", { level: 1, name: "Players" });
  await waitFor(() => expect(document.activeElement).toBe(title));
};

test("an admin forgets a player: the list is back with the focus on its title, and no way back to nobody", async () => {
  const router = open(signedInAt(Date.now()), "/players");
  const list = within((await screen.findByRole("heading", { name: "Whitelist" })).closest("section")!);
  fireEvent.click(list.getByRole("link", { name: "oxid4te" }));
  await title("oxid4te");
  expect(document.getElementById(button(FORGET).getAttribute("aria-describedby")!)?.textContent).toBe("Deletes what Specula knows about them, on all servers.");
  button(FORGET).focus();
  fireEvent.click(button(FORGET));
  expect((await screen.findByRole("alertdialog")).textContent).toMatch(/Forget oxid4te\?.*on all servers.*leave the whitelist.*running ban.*90 days/);
  await sayYes();
  await inList();
  await screen.findByText("oxid4te is forgotten");
  expect(screen.queryByRole("link", { name: "oxid4te" })).toBeNull();
  await act(() => router.navigate(-1));
  expect(router.state.location.pathname).toBe("/servers/survival/players");
});

test("an old password is asked for in the same question, and twice pressed it is one", async () => {
  open(signedInAt(0), "/players/PixelPaula");
  await title("PixelPaula");
  fireEvent.click(button(FORGET));
  const dialog = within(await screen.findByRole("alertdialog", { name: "Forget PixelPaula?" }));
  expect(dialog.getByLabelText("Your password")).toBeTruthy();
  dev!.setAnswers({ slow: true });
  const forget = vi.spyOn(api, "forgetPlayer");
  await sayYes("long enough");
  await waitFor(() => expect(button(FORGET).getAttribute("aria-busy")).toBe("true"));
  fireEvent.click(button(FORGET));
  expect(screen.queryByText("PixelPaula is forgotten")).toBeNull();
  await screen.findByText("PixelPaula is forgotten");
  expect(forget).toHaveBeenCalledTimes(1);
  await inList();
});

test("when it fails everything is still there, and try again leads on", async () => {
  open(signedInAt(Date.now()), "/players/PixelPaula");
  await title("PixelPaula");
  dev!.setAnswers({ fail: true });
  fireEvent.click(button(FORGET));
  await sayYes();
  await screen.findByText("PixelPaula was not forgotten");
  await title("PixelPaula");
  expect(useStore.getState().servers[0].whitelist).toContain("PixelPaula");
  dev!.setAnswers({ fail: false });
  fireEvent.click(button("Try again"));
  await inList();
});

test("nobody is forgotten while they play, on any server, and the reason stands beside the button", async () => {
  const router = open(signedInAt(Date.now()), "");
  await act(() => router.navigate("/servers/modded/players/oxid4te"));
  await title("oxid4te");
  fireEvent.click(button(FORGET));
  await screen.findByRole("alertdialog");
  // They come in while the question is open.
  act(() => joins("oxid4te"));
  await sayYes();
  expect(dev!.servers()[2].whitelist).toContain("oxid4te");
  const why = "oxid4te is playing on Survival. Wait until they have left to forget them.";
  await waitFor(() => expect(screen.getAllByText(why)).toHaveLength(2));
  expect(button(FORGET).getAttribute("aria-disabled")).toBe("true");
  expect(document.getElementById(button(FORGET).getAttribute("aria-describedby")!)?.textContent).toBe(why);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  fireEvent.click(button(FORGET));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("someone else forgets the player on this page: it says that nothing is left, and a late yes too", async () => {
  // Nothing in the server's lists knows them, only their visits.
  open(signedInAt(Date.now()), "/players/Birkenrinde");
  await title("Birkenrinde");
  await act(() => api.disallow("survival", "Birkenrinde"));
  await act(() => api.allow("survival", "Birkenrinde"));
  fireEvent.click(button(FORGET));
  await screen.findByRole("alertdialog");
  act(() => dev!.triggers.forgotten.run({ ...dev!.servers()[0], whitelist: ["Birkenrinde"] }));
  await screen.findByRole("heading", { level: 1, name: "Nothing left to show about Birkenrinde", hidden: true });
  await sayYes();
  await inList();
  await screen.findByText("Nothing left to show about Birkenrinde");
});

test.each(["mira", "jonas"])("%s gets no button for it", async (who) => {
  open(who, "/players/Haselmaus");
  await title("Haselmaus");
  expect(screen.queryByRole("button", { name: FORGET })).toBeNull();
});

test("gone from this server and playing on another one: it says that they were not forgotten", async () => {
  const router = open(signedInAt(Date.now()), "");
  await screen.findByRole("heading", { name: "Whitelist" });
  await act(() => api.allow("creative", "Birkenrinde"));
  await act(() => router.navigate("/servers/creative/players/Birkenrinde"));
  await title("Birkenrinde");
  fireEvent.click(button(FORGET));
  await screen.findByRole("alertdialog");
  await act(() => api.disallow("creative", "Birkenrinde"));
  act(() => joins("Birkenrinde"));
  await sayYes();
  await screen.findByText("Birkenrinde is playing on Survival. Wait until they have left to forget them.");
  expect(router.state.location.pathname).toBe("/servers/creative/players/Birkenrinde");
  expect(dev!.servers()[0].whitelist).toContain("Birkenrinde");
});

test("only the ban is left: a lost answer still counts as done, and the button says why it has nothing to do", async () => {
  const router = open(signedInAt(Date.now()), "/players/xX_griefer_Xx");
  await title("xX_griefer_Xx");
  const real = api.forgetPlayer;
  vi.spyOn(api, "forgetPlayer").mockImplementationOnce(async (name) => {
    await real(name);
    throw new ApiError("late");
  });
  fireEvent.click(button(FORGET));
  await sayYes();
  await inList();
  await screen.findByText("xX_griefer_Xx is forgotten");
  await act(() => router.navigate("/servers/survival/players/xX_griefer_Xx"));
  await title("xX_griefer_Xx");
  screen.getByText("Took apart three houses at spawn");
  screen.getByText("No visit known");
  expect(fact("First seen")).toBe("Not known");
  expect(screen.queryByText(/never/i)).toBeNull();
  expect(button(FORGET).getAttribute("aria-disabled")).toBe("true");
  expect(document.getElementById(button(FORGET).getAttribute("aria-describedby")!)?.textContent).toBe("Only the ban is left. It goes when it ends.");
  fireEvent.click(button(FORGET));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test.each([
  ["Haselmaus", /^(Accept|Decline)$/, 2],
  ["oxid4te", /^Close the report/, 1],
])("while %s is being forgotten their request and reports wait, and are back when it fails", async (name, others, count) => {
  open(signedInAt(Date.now()), `/players/${name}`);
  await title(name);
  let fails = (_error: Error) => {};
  vi.spyOn(api, "forgetPlayer").mockReturnValueOnce(new Promise((_, reject) => (fails = reject)));
  const waits = () => screen.getAllByRole("button", { name: others }).map((one) => one.getAttribute("aria-disabled"));
  const { requests, reports } = dev!.servers()[0];
  fireEvent.click(button(FORGET));
  await sayYes();
  await waitFor(() => expect(waits()).toEqual(Array(count).fill("true")));
  fireEvent.click(screen.getAllByRole("button", { name: others })[0]);
  await act(async () => fails(new Error("Broken")));
  await screen.findByText(`${name} was not forgotten`);
  await waitFor(() => expect(waits()).toEqual(Array(count).fill(null)));
  expect(dev!.servers()[0]).toMatchObject({ requests, reports });
});

test("accepted from Discord and off the whitelist again without a visit: the page stays, because the Discord name does", async () => {
  open(signedInAt(Date.now()), "/players/Haselmaus");
  await title("Haselmaus");
  fireEvent.click(button("Accept"));
  await waitFor(() => expect(dev!.servers()[0].whitelist).toContain("Haselmaus"));
  fireEvent.click(await screen.findByRole("button", { name: "Remove from whitelist" }));
  await waitFor(() => expect(dev!.servers()[0].whitelist).not.toContain("Haselmaus"));
  await waitFor(() => expect(fact("Whitelist")).toBe("Not on it"));
  expect(fact("Discord name")).toContain("@haselmaus");
  fireEvent.click(button(FORGET));
  await sayYes();
  await inList();
  expect(dev!.servers()[0].discordNames.some((d) => d.player === "Haselmaus")).toBe(false);
});

test("known only from a report page: the page comes with the report, and forgetting leads back to the list", async () => {
  open(signedInAt(Date.now()), "/players/Waldkauz");
  await title("Nobody by that name was here");
  act(() => dev!.triggers.reportPage.run(dev!.servers()[0]));
  await title("Waldkauz");
  fireEvent.click(button(FORGET));
  await sayYes();
  await inList();
  await screen.findByText("Waldkauz is forgotten");
  expect(dev!.servers()[0].reports!.some((report) => report.by === "Waldkauz")).toBe(false);
});

test("an answer from before that comes late does not bring the forgotten player back", async () => {
  open(signedInAt(Date.now()), "/players/PixelPaula");
  await title("PixelPaula");
  // Only their visits are left, no list of the server.
  await act(() => api.disallow("survival", "PixelPaula"));
  await waitFor(() => expect(fact("Whitelist")).toBe("Not on it"));
  const old = await api.player("survival", "PixelPaula");
  let late = (_player: typeof old) => {};
  const asked = vi.spyOn(api, "player").mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  expect(asked).toHaveBeenCalledTimes(1);
  // The tab comes back once more while that one runs.
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  act(() => dev!.triggers.forgotten.run({ ...dev!.servers()[0], whitelist: ["PixelPaula"] }));
  await title("Nothing left to show about PixelPaula");
  await act(async () => late(old));
  await title("Nothing left to show about PixelPaula");
  expect(screen.queryByRole("heading", { level: 1, name: "PixelPaula" })).toBeNull();
});

test("what this version cannot do yet is said so, and nothing is asked afterwards", async () => {
  open(signedInAt(Date.now()), "/players/PixelPaula");
  await title("PixelPaula");
  vi.spyOn(api, "forgetPlayer").mockRejectedValue(new NotBuiltError());
  const asked = vi.spyOn(api, "player");
  fireEvent.click(button(FORGET));
  await sayYes();
  await screen.findByText("This version of Specula cannot do that yet.");
  expect(screen.queryByText(/not forgotten|is forgotten/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  expect(asked).not.toHaveBeenCalled();
  await title("PixelPaula");
});

test.each(["forbidden", "signedOut", "wait", "busy", "invalid"] as const)("a refusal is never taken for done, also when no server shows the player any more: %s", async (code) => {
  open(signedInAt(Date.now()), "/players/PixelPaula");
  await title("PixelPaula");
  vi.spyOn(api, "forgetPlayer").mockRejectedValue(new ApiError(code));
  const asked = vi.spyOn(api, "player").mockResolvedValue(null);
  fireEvent.click(button(FORGET));
  await sayYes();
  await screen.findByText("PixelPaula was not forgotten");
  expect(asked).not.toHaveBeenCalled();
  await title("PixelPaula");
});

test("a lost answer is not taken for done when the admin became a helper meanwhile, who sees less", async () => {
  open(signedInAt(Date.now()), "/players/PixelPaula");
  await title("PixelPaula");
  let lost = (_error: Error) => {};
  vi.spyOn(api, "forgetPlayer").mockReturnValue(new Promise((_, reject) => (lost = reject)));
  vi.spyOn(api, "player").mockResolvedValue(null);
  fireEvent.click(button(FORGET));
  await sayYes();
  await waitFor(() => expect(button(FORGET).getAttribute("aria-busy")).toBe("true"));
  act(() => useStore.setState({ session: { status: "signedIn", confirmedFor: 0, account: { id: accountId()!, name: "admin", admin: false, ownPassword: true, servers: { survival: "helper" } } } }));
  await act(async () => lost(new ApiError("unreachable")));
  await screen.findByText("PixelPaula was not forgotten");
});
