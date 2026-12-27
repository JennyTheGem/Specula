import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { setSession, useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false, ended: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(search = "") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers", `/activity${search}`] });
  render(<RouterProvider router={router} />);
  await screen.findByRole("region", { name: "Activity" });
  const rows = () => [...document.querySelectorAll(".activityRow")].map((row) => row.querySelector(".beyListRow__main")!);
  await vi.waitFor(() => expect(document.querySelector(".beySkeleton")).toBeNull());
  return { router, rows, texts: () => rows().map((row) => row.textContent ?? "") };
}
const chip = (name: string) => screen.getByRole("button", { name });

test("the newest day comes first, names lead on, and what is gone is only text", async () => {
  const { rows } = await open();
  expect(rows()).toHaveLength(50);
  expect(screen.getAllByRole("heading", { level: 2 })[0].textContent).toMatch(/Today|Yesterday/);
  const accepted = rows().find((row) => row.textContent!.includes("Accepted the join request from PixelPaula"))! as HTMLElement;
  expect(within(accepted).getByRole("link", { name: "PixelPaula" }).getAttribute("href")).toBe("/servers/creative/players/PixelPaula");
  expect(within(accepted).getByRole("link", { name: "Creative" }).getAttribute("href")).toBe("/servers/creative");
  const declined = rows().find((row) => row.textContent!.includes("FreeDiamonds"))! as HTMLElement;
  expect(within(declined).queryByRole("link", { name: "FreeDiamonds" })).toBeNull();
  const gone = rows().filter((row) => row.textContent!.endsWith("Winter event")) as HTMLElement[];
  expect(gone.length).toBeGreaterThan(0);
  for (const row of gone) expect(within(row).queryByRole("link")).toBeNull();
});

test("a new entry comes in on top, a filter keeps out what does not match", async () => {
  const { texts } = await open("?kind=players&server=survival&person=mira");
  const before = texts();
  expect(before.length).toBeGreaterThan(0);
  await act(() => api.setRestartAfterCrash("survival", false));
  await act(() => api.kick("survival", "Mossfox", ""));
  expect(texts()).toEqual(before);
  localStorage.setItem("specula-sample-session", "mira");
  await act(() => api.kick("survival", "TinkerTom", "Too loud"));
  localStorage.setItem("specula-sample-session", "admin");
  // The answer to the last event came as mira, who may not read it.
  await act(async () => dev!.addActivity());
  await vi.waitFor(() => expect(texts().length).toBeGreaterThan(before.length));
  expect(texts().some((text) => text.includes("Kicked TinkerTom: Too loud"))).toBe(true);
  expect(texts().slice(-before.length)).toEqual(before);
});

test("a name stops being a link once that player has no page any more", async () => {
  const { texts } = await open();
  await act(() => api.allow("survival", "Waldkauz77"));
  expect(await screen.findByRole("link", { name: "Waldkauz77" })).toBeTruthy();
  await act(() => api.disallow("survival", "Waldkauz77"));
  await vi.waitFor(() => expect(texts().filter((text) => text.includes("Waldkauz77"))).toHaveLength(2));
  expect(screen.queryByRole("link", { name: "Waldkauz77" })).toBeNull();
});

test("filters are in the address, back undoes the last one, and the empty page clears them", async () => {
  const { router, rows } = await open();
  fireEvent.click(chip("Settings"));
  await vi.waitFor(() => expect(router.state.location.search).toBe("?kind=settings"));
  await vi.waitFor(() => expect(rows().length).toBe(4));
  fireEvent.click(chip("Players"));
  await vi.waitFor(() => expect(router.state.location.search).toBe("?kind=players%2Csettings"));
  await act(() => router.navigate(-1));
  expect([chip("Settings"), chip("Players")].map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
  await act(() => router.navigate("/activity?person=jonas&kind=settings,constructor"));
  fireEvent.click(await screen.findByRole("button", { name: "Clear filters" }));
  await vi.waitFor(() => expect(rows()).toHaveLength(50));
  expect(router.state.location.search).toBe("");
  expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Server" }));
});

test("older entries follow, and the first of them gets the focus", async () => {
  const { rows } = await open();
  const more = screen.getByRole("button", { name: "Show older" });
  const oldest = rows()[49];
  more.focus();
  fireEvent.click(more);
  fireEvent.click(more);
  await vi.waitFor(() => expect(rows().length).toBeGreaterThan(50));
  // The rows that were there stay the same ones, a screen reader keeps its place.
  expect(oldest.isConnected).toBe(true);
  const total = rows().length;
  expect(new Set(rows()).size).toBe(total);
  expect(document.activeElement).toBe(rows()[50].closest("li"));
  expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  // A live entry leaves them there.
  await act(async () => dev!.addActivity());
  expect(rows()).toHaveLength(total + 1);
});

test("going back from a player keeps the older entries, another account starts over", async () => {
  const { router, rows, texts } = await open();
  fireEvent.click(screen.getByRole("button", { name: "Show older" }));
  await vi.waitFor(() => expect(rows().length).toBeGreaterThan(50));
  const before = texts();
  const away = async () => {
    fireEvent.click(screen.getAllByRole("link", { name: "PixelPaula" })[0]);
    await screen.findByRole("heading", { name: "PixelPaula" });
  };
  await away();
  // Slow, so only what was kept can be there.
  vi.spyOn(api, "activity").mockReturnValue(new Promise(() => {}));
  await act(async () => router.navigate(-1));
  await vi.waitFor(() => expect(texts()).toEqual(before));
  await act(async () => router.navigate(1));
  act(() => setSession({ status: "signedIn", confirmedFor: 0, account: { id: "a9", name: "second", admin: true, servers: {} } }));
  await act(async () => router.navigate(-1));
  await screen.findByRole("region", { name: "Activity" });
  expect(rows()).toHaveLength(0);
});

test("a moderator has no such page, and an admin who loses the role is sent away", async () => {
  const { router } = await open();
  act(() => setSession({ status: "signedIn", confirmedFor: 0, account: { id: "a2", name: "mira", admin: false, servers: { survival: "moderator" } } }));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/servers"));
  expect(screen.queryByRole("link", { name: "Activity" })).toBeNull();
});
