import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { HOURS_KEPT, type PlayHours } from "../playHours";
import { useStore } from "../store";

const HOUR = 3_600_000;
// A Monday, 00:00 in UTC.
const END = Date.parse("2026-01-12T00:00:00Z");

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (as: string, page: string) => {
  localStorage.setItem("specula-sample-session", as);
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [`/servers/survival/${page}`] })} useTransitions={false} />);
};
const answer = (players: (hour: number, day: number) => number | null): PlayHours => ({
  timeZone: "UTC",
  hours: Array.from({ length: HOURS_KEPT }, (_, i) => END - (HOURS_KEPT - i) * HOUR).map((at) => ({ at, players: players(new Date(at).getUTCHours(), new Date(at).getUTCDay()) })),
});
const pane = async () => within((await screen.findByRole("heading", { name: "When people play" })).closest("section")!);

test("the chart says the answer in words, and off is not nobody", async () => {
  // On Saturdays 3 at 20:00, else 1 from 10:00 on. Off on Sunday morning.
  // As late as UTC, but never the zone of the computer that runs this.
  vi.spyOn(api, "playHours").mockResolvedValue({ ...answer((hour, day) => (day === 0 && hour < 5 ? null : day === 6 && hour === 20 ? 3 : hour >= 10 ? 1 : 0)), timeZone: "Africa/Abidjan" });
  open("mira", "players");
  const chart = await pane();
  await chart.findByText("Busiest on Saturday at 20:00, with 3 players online. From 00:00 to 10:00 nobody was online on any day.");
  chart.getByText(/times are Africa\/Abidjan$/);
  const cells = chart.getAllByRole("gridcell").map((cell) => cell.textContent);
  expect(cells).toContain("Saturday, 20:00 to 21:00: 3 players");
  expect(cells).toContain("Sunday, 04:00 to 05:00: Server off");
  expect(cells).toContain("Sunday, 05:00 to 06:00: Nobody");
  expect(cells).toContain("Monday, 23:00 to 00:00: 1 player");
});

test("with one hour so far it is the busiest and not also the quietest", async () => {
  const ask = vi.spyOn(api, "playHours").mockResolvedValue({ timeZone: "UTC", hours: [{ at: END - 4 * HOUR, players: 1 }] });
  open("mira", "players");
  await screen.findByText("Busiest on Sunday at 20:00, with 1 player online.");
  cleanup();
  // A second one with fewer is the quietest.
  ask.mockResolvedValue({ timeZone: "UTC", hours: [{ at: END - 4 * HOUR, players: 2 }, { at: END - 3 * HOUR, players: 1 }] });
  open("mira", "players");
  await screen.findByText("Busiest on Sunday at 20:00, with 2 players online. Quietest from 21:00 to 22:00, with 1 player at most.");
});

test("a server that never ran has a line in place of the chart, a failure says so", async () => {
  const ask = vi.spyOn(api, "playHours").mockResolvedValue({ timeZone: "UTC", hours: [] });
  open("admin", "players");
  await (await pane()).findByText(/Nothing is recorded for the last 7 days yet/);
  expect(screen.queryByRole("grid")).toBeNull();
  cleanup();
  ask.mockRejectedValue(new Error("offline"));
  open("admin", "players");
  const failed = await pane();
  await failed.findByText(/could not be loaded/);
  ask.mockResolvedValue({ timeZone: "UTC", hours: [] });
  const again = failed.getByRole("button", { name: "Try again" });
  again.focus();
  await act(async () => void fireEvent.click(again));
  await failed.findByText(/Nothing is recorded for the last 7 days yet/);
  await waitFor(() => expect(document.activeElement?.textContent).toBe("When people play"));
});

test("a helper does not see it and nothing asks for it", async () => {
  const ask = vi.spyOn(api, "playHours");
  open("jonas", "players");
  await screen.findByRole("heading", { name: "Playing now" });
  expect(screen.queryByRole("heading", { name: "When people play" })).toBeNull();
  expect(ask).not.toHaveBeenCalled();
});

test("a new job can take the quietest time of its days", async () => {
  vi.spyOn(api, "playHours").mockResolvedValue(answer((hour, day) => (hour >= 2 && hour < 7 ? 0 : day === 1 && hour >= 10 && hour < 20 ? 0 : 1)));
  open("admin", "settings/schedule");
  fireEvent.click(await screen.findByRole("button", { name: "Add a job" }));
  const form = within(screen.getByRole("dialog", { name: "Add a job" }));
  const quiet = await form.findByRole("button", { name: "Use the quietest time, 04:00" });
  fireEvent.click(quiet);
  expect(quiet.getAttribute("aria-disabled")).toBe("true");
  for (const day of ["Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]) fireEvent.click(form.getByRole("button", { name: day }));
  fireEvent.click(form.getByRole("button", { name: "Use the quietest time, 15:00" }));
  form.getByText("Nobody was online then in the last 7 days.");
  fireEvent.click(form.getByRole("button", { name: "Add" }));
  await screen.findByRole("heading", { name: "Restart, Mon, 15:00" });
});

test("while it loads the chart has its place, and a screen reader hears it once", async () => {
  vi.spyOn(api, "playHours").mockReturnValue(new Promise(() => {}));
  open("mira", "players");
  const chart = await pane();
  expect(chart.getAllByRole("status", { name: "Loading when people play" })).toHaveLength(1);
  expect(document.querySelectorAll(".playHoursPane .beyHeatmap")).toHaveLength(1);
  expect(chart.queryByRole("button", { name: "Try again" })).toBeNull();
});
