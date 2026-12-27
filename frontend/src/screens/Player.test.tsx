import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { dev } from "../api";
import App from "../App";
import { showDev } from "../dev/open";
import i18n from "../i18n";
import { useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("scrollTo", () => {});
  // Nobody comes or goes on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  dev!.setAnswers({ fail: false });
  showDev(false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (as: string, path: string) => {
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
});

test("the dev tools open a player and an unknown one", async () => {
  const router = open("admin", "/players");
  showDev(true);
  fireEvent.click(await screen.findByRole("button", { name: "Unknown player" }));
  await title("Nobody by that name was here");
  fireEvent.click(button("Player page"));
  await title("Mossfox");
  expect(router.state.location.pathname).toBe("/servers/survival/players/Mossfox");
});
