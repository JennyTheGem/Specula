import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const PLAYERS = "/servers/survival/players";
const open = async (as: string, path = PLAYERS) => {
  localStorage.setItem("specula-sample-session", as);
  // Else a second account in one test keeps the rights of the first.
  useStore.setState({ session: null, servers: [], loaded: false });
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />);
  await screen.findByRole("heading", path === PLAYERS ? { name: "Playing now" } : { level: 1 });
};
const pane = () => screen.queryByRole("heading", { name: "Reports" })?.closest("section");
const rows = () => within(pane()!).queryAllByRole("listitem").length;
const closer = (name: string) => within(pane()!).getByRole("button", { name: `Close the report about ${name}` });
/** The panes of the column with this heading, from the top. */
const column = (name: string) => [...screen.getByRole("heading", { name }).closest(".column")!.querySelectorAll("h2")].map((h) => h.textContent);
/** Switched off, and the last open one closed. */
const noReports = () => {
  act(() => dev!.triggers.reportsOff.run(dev!.servers()[0]));
  act(() => {
    for (const { id } of dev!.servers()[0].reports!) void api.closeReport("survival", id);
  });
};

test("a moderator sees and closes reports, and a failed close brings it back", async () => {
  await open("mira");
  expect(rows()).toBe(2);
  let fail = () => {};
  const spy = vi.spyOn(api, "closeReport").mockImplementation(() => new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  fireEvent.click(closer("TinkerTom"));
  expect(rows()).toBe(1);
  await act(async () => fail());
  expect(rows()).toBe(2);
  expect(getToasts().at(-1)!.message).toBe("The report about TinkerTom is still open");
  spy.mockRestore();
  fireEvent.click(closer("TinkerTom"));
  await waitFor(() => expect(getToasts().at(-1)!.message).toBe("Report about TinkerTom closed"));
  expect(dev!.servers()[0].reports).toHaveLength(1);
});

test("the answer to my close got lost and the report is gone: it is closed, and nobody else is named", async () => {
  await open("mira");
  const real = api.closeReport;
  vi.spyOn(api, "closeReport").mockImplementationOnce(async (...args) => (await real(...args), Promise.reject(new ApiError("late"))));
  await act(async () => void fireEvent.click(closer("TinkerTom")));
  await waitFor(() => expect(getToasts().map(({ message }) => message)).toEqual(["Report about TinkerTom closed"]));
});

test("the answer to my close got lost before the live data had it: it says so, and trying again finds it closed", async () => {
  await open("mira");
  vi.spyOn(api, "closeReport").mockRejectedValueOnce(new ApiError("unreachable")).mockRejectedValueOnce(new ApiError("gone"));
  const said = () => getToasts().map(({ message, actionLabel }) => [message, actionLabel]);
  await act(async () => void fireEvent.click(closer("TinkerTom")));
  await waitFor(() => expect(said()).toEqual([["No answer about TinkerTom. Check whether it worked.", "Try again"]]));
  await act(async () => void getToasts()[0].action!());
  await waitFor(() => expect(said()).toEqual([["The report about TinkerTom is closed already", undefined]]));
});

test("the text opens with everything in it, and a kick starts there", async () => {
  await open("mira");
  fireEvent.click(within(pane()!).getByRole("button", { name: /Took iron/ }));
  const all = within(await screen.findByRole("dialog", { name: "Report" }));
  all.getByText(/blue boat/);
  all.getByRole("group", { name: "TinkerTom" });
  fireEvent.click(all.getByRole("button", { name: "Kick" }));
  const ask = await screen.findByRole("dialog", { name: "Kick TinkerTom?" });
  // Nothing of the report goes to the player.
  expect(within(ask).getByRole<HTMLInputElement>("textbox").value).toBe("");
});

test("the search finds who was reported and who wrote it", async () => {
  await open("mira");
  const field = within(pane()!).getByLabelText("Search in Reports");
  for (const [text, found] of [["tinker", 1], ["@kessel.k", 1], ["Kupfer", 1], ["lena_baut", 1], ["oxid", 1], ["nobody", 0]] as const) {
    fireEvent.change(field, { target: { value: text } });
    expect([text, rows()]).toEqual([text, found]);
  }
});

test("a helper sees none, and the pane is gone while they are off", async () => {
  await open("jonas");
  expect(pane()).toBeFalsy();
  cleanup();
  await open("mira");
  act(() => {
    for (const { id } of dev!.servers()[0].reports!) void api.closeReport("survival", id);
  });
  within(pane()!).getByText("No open reports.");
  act(() => dev!.triggers.reportsOff.run(dev!.servers()[0]));
  expect(pane()).toBeFalsy();
});

test("the player's page shows what was written and whom they picked", async () => {
  await open("mira", "/servers/survival/players/oxid4te");
  await screen.findByRole("heading", { name: "oxid4te" });
  const box = within(pane()!);
  box.getByText(/put up a fence/);
  box.getByText("Picked in Discord as @oxid");
  fireEvent.click(box.getByRole("button", { name: "Close the report from @kessel.k" }));
  await waitFor(() => expect(pane()).toBeFalsy());
});

test("a double click closes one report, not the next one too", async () => {
  const [one] = dev!.servers()[0].reports!;
  await open("mira", "/servers/survival/players/TinkerTom");
  await screen.findByRole("heading", { name: "TinkerTom" });
  act(() => dev!.triggers.report.run({ ...dev!.servers()[0], online: [{ name: "TinkerTom", joinedAt: 1 }] }));
  expect(rows()).toBe(2);
  fireEvent.click(within(pane()!).getByRole("button", { name: "Close the report from @haselmaus" }), { detail: 1 });
  fireEvent.click(within(pane()!).getByRole("button", { name: "Close the report from @lena.b" }), { detail: 2 });
  await waitFor(() => expect(dev!.servers()[0].reports).toHaveLength(2));
  expect(dev!.servers()[0].reports).toContainEqual(one);
});

test("badge, server list and dashboard count what waits, each account its own", async () => {
  await open("mira", "/servers/survival");
  const badge = () => screen.getByRole("link", { name: /^Players/ }).textContent;
  await waitFor(() => expect(pane()).toBeTruthy());
  expect(badge()).toMatch(/5/);
  screen.getByText(/3 join requests, 2 reports/);
  act(() => {
    for (const { id } of dev!.servers()[0].reports!) void api.closeReport("survival", id);
  });
  expect(pane()).toBeFalsy();
  expect(badge()).toMatch(/3/);
  cleanup();
  dev!.reset();
  await open("mira", "/servers");
  await screen.findByRole("button", { name: "5 waiting" });
  cleanup();
  await open("jonas", "/servers");
  await screen.findByRole("button", { name: "3 requests" });
});

test("on the dashboard the reports stand under the backups, for a moderator over the whitelist", async () => {
  await open("admin", "/servers/survival");
  expect(column("Backups")).toEqual(["Backups", "Reports"]);
  expect(column("Whitelist")).toEqual(["Wants to join", "Whitelist"]);
  noReports();
  await waitFor(() => expect(column("Backups")).toEqual(["Backups"]));
  cleanup();
  dev!.reset();
  await open("mira", "/servers/survival");
  expect(column("Whitelist")).toEqual(["Wants to join", "Reports", "Whitelist"]);
  expect(screen.queryByRole("heading", { name: "Backups" })).toBeNull();
});

test.each(["admin", "mira"])("on the players page the reports stand above the banned, for %s", async (as) => {
  await open(as);
  expect(column("Banned")).toEqual(["Reports", "Banned"]);
  expect(column("Wants to join")).toEqual(["Wants to join"]);
  noReports();
  await waitFor(() => expect(column("Banned")).toEqual(["Banned"]));
});

test("the focus stays on the page when the pane leaves with its last report", async () => {
  await open("mira");
  act(() => dev!.triggers.reportsOff.run(dev!.servers()[0]));
  await waitFor(() => expect(rows()).toBe(2));
  fireEvent.click(closer("TinkerTom"));
  const real = api.closeReport;
  let pass = () => {};
  vi.spyOn(api, "closeReport").mockImplementation((...args) => new Promise((resolve) => (pass = () => resolve(real(...args)))));
  closer("oxid4te").focus();
  fireEvent.click(closer("oxid4te"));
  // The row is gone at once, the pane only with the answer.
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Reports"));
  await act(async () => pass());
  await waitFor(() => expect(pane()).toBeFalsy());
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Banned"));
});

test("a report from the page never looks proven: no @, no link and no face for who wrote it", async () => {
  await open("mira");
  act(() => dev!.triggers.reportPage.run(dev!.servers()[0]));
  const row = within(pane()!).getAllByRole("listitem")[0];
  within(row).getByText(/Report page, unverified: Waldkauz/);
  expect(row.textContent).not.toContain("@");
  expect(within(row).queryByRole("link", { name: /Waldkauz/ })).toBeNull();
  fireEvent.click(within(row).getByRole("button", { name: /Broke the gate/ }));
  within(await screen.findByRole("dialog", { name: "Report" })).getByText(/Nobody has checked that Waldkauz wrote this/);
  cleanup();
  await open("mira", "/servers/survival/players/Mossfox");
  await screen.findByRole("heading", { name: "Mossfox" });
  within(pane()!).getByText(/unverified: Waldkauz/);
  within(pane()!).getByText(/Nobody has checked that Waldkauz wrote this/);
  fireEvent.click(within(pane()!).getByRole("button", { name: "Close the report from the report page, unverified: Waldkauz" }));
  await waitFor(() => expect(dev!.servers()[0].reports).toHaveLength(2));
});

const line = (row: HTMLElement) => row.querySelector(".reportedBy")!.textContent;
const tags = (inside: HTMLElement) => [...inside.querySelectorAll(".playerTag")].map((a) => [a.textContent, a.getAttribute("href")]);
const page = (name: string) => `/servers/survival/players/${name}`;
const openNote = async (row: HTMLElement) => {
  fireEvent.click(row.querySelector(".requestNote")!);
  return screen.findByRole("dialog", { name: "Report" });
};

test("the writer's name leads to their page, and does not open the note", async () => {
  await open("mira");
  const row = within(pane()!).getAllByRole("listitem")[0];
  expect(line(row)).toMatch(/^Reported by lena_baut @lena\.b, /);
  expect(tags(row)).toEqual([["lena_baut @lena.b", page("lena_baut")]]);
  const note = await openNote(row);
  expect([...note.querySelectorAll("dt")].map((dt) => dt.textContent)).toEqual(["Player", "Reported by"]);
  expect(tags(note)).toEqual([["TinkerTom", page("TinkerTom")], ["lena_baut @lena.b", page("lena_baut")]]);
  fireEvent.keyDown(note, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(within(row).getByRole("link", { name: "lena_baut @lena.b" }));
  await screen.findByRole("heading", { level: 1, name: "lena_baut" });
  expect(screen.queryByRole("dialog")).toBeNull();
  cleanup();
  await open("mira");
  fireEvent.click(within(await openNote(within(pane()!).getAllByRole("listitem")[0])).getByRole("link", { name: "lena_baut @lena.b" }));
  await screen.findByRole("heading", { level: 1, name: "lena_baut" });
});

test("a click with a key held stays the browser's, in the note too", async () => {
  await open("mira");
  const note = await openNote(within(pane()!).getAllByRole("listitem")[0]);
  const writer = within(note).getByRole("link", { name: "lena_baut @lena.b" });
  const taken: string[] = [];
  // Prevented here, jsdom cannot open anything.
  const browser = (event: Event) => void (event.defaultPrevented ? taken.push("app") : event.preventDefault());
  window.addEventListener("click", browser);
  for (const key of ["altKey", "ctrlKey", "metaKey", "shiftKey"]) fireEvent.click(writer, { [key]: true });
  window.removeEventListener("click", browser);
  expect(taken).toEqual([]);
  expect(screen.getByRole("dialog", { name: "Report" })).toBe(note);
});

test("a writer with several players: no link in the row, all of them in the note", async () => {
  await open("mira");
  act(() => dev!.triggers.reportTwo.run(dev!.servers()[0]));
  const row = within(pane()!).getAllByRole("listitem")[0];
  expect(line(row)).toMatch(/^Reported by @kessel\.zwei, /);
  expect(tags(row)).toEqual([]);
  const note = await openNote(row);
  within(note).getByText("@kessel.zwei plays here as");
  expect(tags(note).slice(1)).toEqual([["Kesselflicker", page("Kesselflicker")], ["Kesselhaus", page("Kesselhaus")]]);
});

test("a writer without a player is only a Discord name", async () => {
  await open("mira");
  act(() => dev!.triggers.report.run(dev!.servers()[0]));
  const row = within(pane()!).getAllByRole("listitem")[0];
  expect(line(row)).toMatch(/^Reported by @haselmaus, /);
  expect(tags(row)).toEqual([]);
  const note = await openNote(row);
  within(note).getByText("@haselmaus");
  expect(tags(note)).toHaveLength(1);
});

// lena_baut is a player here, oxid and lena.b are Discord names of players.
test.each(["lena_baut", "oxid", "mossfox"])("%s typed on the report page stays unverified, without link and face", async (by) => {
  dev!.publicPage("reportPage", "survival");
  expect(await api.report("survival", { by, player: "TinkerTom", text: "Something" })).toBe("sent");
  await open("mira");
  const row = within(pane()!).getAllByRole("listitem")[0];
  expect(line(row)).toMatch(new RegExp(`^Report page, unverified: ${by}, `));
  expect(tags(row)).toEqual([]);
  const note = await openNote(row);
  const who = note.querySelectorAll("dd")[1];
  expect(who.textContent).toBe(`${by}, unverified`);
  expect(who.querySelector("a, .playerFace")).toBeNull();
  cleanup();
  await open("mira", page("TinkerTom"));
  await screen.findByRole("heading", { level: 1, name: "TinkerTom" });
  expect(tags(pane()!)).toEqual([["lena_baut @lena.b", page("lena_baut")]]);
});

test("on a player's page the writer is a link, but never to the page itself", async () => {
  await open("mira", page("TinkerTom"));
  await screen.findByRole("heading", { level: 1, name: "TinkerTom" });
  expect(tags(pane()!)).toEqual([["lena_baut @lena.b", page("lena_baut")]]);
  cleanup();
  // Haselmaus is known by their request, and reports themselves.
  const [server] = dev!.servers();
  await api.answerRequest("survival", "r1", true);
  dev!.triggers.report.run({ ...dev!.servers()[0], online: [{ ...server.online[0], name: "Haselmaus" }] });
  await open("mira", page("Haselmaus"));
  await screen.findByRole("heading", { level: 1, name: "Haselmaus" });
  expect(line(pane()!)).toMatch(/^Reported by Haselmaus @haselmaus, /);
  expect(tags(pane()!)).toEqual([]);
});
