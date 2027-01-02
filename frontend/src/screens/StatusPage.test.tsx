import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, type Server } from "../api";
import { DEFAULT_MAP_PAGE } from "../api/mapPage";
import { SAMPLE_ICON } from "../api/sampleIcon";
import { DEFAULT_STATUS_PAGE, publicStatus } from "../api/statusPage";
import { setClock } from "../clock";
import { LocaleContext } from "../components/beyond/settings/locale";
import StatusView from "../components/StatusView";
import i18n from "../i18n";
import { setLook } from "../look";
import { usePublicAccent } from "../publicAccent";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  as("admin");
});
afterEach(() => {
  cleanup();
  setClock(Date.now());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);

test("offline stays apart from online when the server or whoever looks has a red accent", async () => {
  const status = (await api.status("survival"))!;
  for (const [accent, mine, green] of [[null, null, false], [null, "#c62828", true], ["#2b7fd6", "#c62828", false], ["#c62828", null, true]] as const) {
    vi.spyOn(api, "status").mockResolvedValue({ ...status, accent });
    setLook({ accent: mine });
    open("/status/survival");
    const chart = (await screen.findByRole("heading", { name: /online in the last/ })).closest("section")!;
    expect(chart.hasAttribute("data-green")).toBe(green);
    cleanup();
  }
  setLook({ accent: null });
});

test("anyone opens the status page, and an unknown server looks like one that is off", async () => {
  as("");
  open("/status/survival");
  await screen.findByRole("heading", { name: "Survival" });
  screen.getByText("5 of 20 playing");
  expect(screen.queryByText("Mossfox")).toBeNull();
  cleanup();
  const texts = [];
  for (const id of ["creative", "no-such-server"]) {
    const { container } = open(`/status/${id}`);
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("There is no page here"));
    texts.push(container.textContent, document.title);
    cleanup();
  }
  expect(texts.slice(0, 2)).toEqual(texts.slice(2));
});

test("while nobody knows who plays, strangers read neither a count nor that nobody is online", async () => {
  let survival!: Server;
  const stop = api.connect((event) => void (event.type === "server" && event.server.id === "survival" && (survival = event.server)));
  await vi.waitFor(() => expect(survival).toBeDefined());
  stop();
  const page = { ...DEFAULT_STATUS_PAGE, parts: { ...DEFAULT_STATUS_PAGE.parts, players: true, names: true, uptime: false } };
  for (const onlineKnown of [false, true]) {
    const status = publicStatus({ ...survival, online: [], onlineKnown }, page, DEFAULT_MAP_PAGE, false, false, () => []);
    vi.spyOn(api, "status").mockResolvedValue(status);
    open("/status/survival");
    await screen.findByRole("heading", { name: "Survival" });
    screen.getByText("Online");
    expect([screen.queryByText("0 of 20 playing"), screen.queryByText("Nobody is online")].map((one) => one !== null)).toEqual([onlineKnown, onlineKnown]);
    cleanup();
  }
});

test("the page asks every 15 seconds, rests in a hidden tab, and keeps the last state when nobody answers", async () => {
  vi.useFakeTimers();
  const status = (await api.status("survival"))!;
  const ask = vi.spyOn(api, "status").mockResolvedValue(status);
  let hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  open("/status/survival");
  await pass(0);
  const before = ask.mock.calls.length;
  ask.mockResolvedValue({ ...status, online: false });
  await pass(15_000);
  expect(ask.mock.calls.length).toBe(before + 1);
  screen.getByText("Offline", { selector: "strong" });

  hidden = true;
  await pass(60_000);
  expect(ask.mock.calls.length).toBe(before + 1);
  hidden = false;
  ask.mockImplementation(() => new Promise(() => {}));
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  await pass(10_000);
  screen.getByText(/^Specula cannot be reached. This is how it was/);
  screen.getByText("Offline", { selector: "strong" });

  ask.mockResolvedValue(status);
  await pass(15_000);
  expect(screen.queryByText(/cannot be reached/)).toBeNull();
  screen.getByText("Online", { selector: "strong" });
});

test("a map at a new address comes in a new frame, so the back button still leaves the page", async () => {
  vi.useFakeTimers();
  const status = (await api.status("survival"))!;
  const ask = vi.spyOn(api, "status").mockResolvedValue({ ...status, map: "/a.html" });
  open("/status/survival");
  await act(() => vi.advanceTimersByTimeAsync(0));
  const frame = screen.getByTitle("Map of Survival");
  ask.mockResolvedValue({ ...status, map: "/b.html" });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(screen.getByTitle("Map of Survival").getAttribute("src")).toBe("/b.html");
  expect(frame.isConnected).toBe(false);
});

test("the focus starts on the heading, and goes back there when the map in use is gone", async () => {
  vi.useFakeTimers();
  const status = (await api.status("survival"))!;
  const ask = vi.spyOn(api, "status").mockRejectedValue(new Error("no"));
  open("/status/survival");
  await act(() => vi.advanceTimersByTimeAsync(0));
  screen.getByRole("heading", { name: "Status page" });
  ask.mockResolvedValue({ ...status, map: "/a.html" });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  const heading = screen.getByRole("heading", { name: "Survival" });
  expect(document.activeElement).toBe(heading);
  screen.getByTitle("Map of Survival").focus();
  ask.mockResolvedValue({ ...status, map: null });
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(document.activeElement).toBe(heading);
});

test("the chart says how each day went, also in words, and is gone when its part is off", async () => {
  const day = (day: string, on: number, off: number, maintenance = 0) => ({ day, on, off, maintenance });
  const uptime = [day("2026-03-01", 0, 0), day("2026-03-02", 1440, 0), day("2026-03-03", 1439, 1), day("2026-03-04", 0, 0, 1440), day("2026-03-05", 300, 100)];
  const status = { ...(await api.status("survival"))!, uptime };
  const ask = vi.spyOn(api, "status").mockResolvedValue(status);
  open("/status/survival");
  await screen.findByRole("heading", { name: "96.9% online since March 2" });
  const rows = [...document.querySelectorAll(".uptime tbody tr")].map((row) => [...row.children].map((cell) => cell.textContent));
  expect(rows).toEqual([
    ["Sunday, March 1", "Not measured"],
    ["Monday, March 2", "100% online"],
    ["Tuesday, March 3", "99.9% online"],
    ["Wednesday, March 4", "Maintenance"],
    ["Thursday, March 5, so far", "75% online"],
  ]);
  fireEvent.keyDown(screen.getByRole("group", { name: "Uptime" }), { key: "End" });
  expect(document.querySelector(".beyBarChart__readout")!.textContent).toBe("75% onlineThursday, March 5, so far");
  cleanup();
  const { uptime: _, ...without } = status;
  ask.mockResolvedValue(without);
  open("/status/survival");
  await screen.findByRole("heading", { name: "Survival" });
  expect(document.querySelector(".uptime")).toBeNull();
});

test("while it loads and when it never comes, the page says so", async () => {
  vi.useFakeTimers();
  vi.spyOn(api, "status").mockImplementation(() => new Promise(() => {}));
  open("/status/survival");
  screen.getByRole("status", { name: "Loading the status" });
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  screen.getByText("Specula cannot be reached. This page keeps trying.");
  expect(screen.queryByRole("status", { name: "Loading the status" })).toBeNull();
  vi.useRealTimers();
});

test("Try again asks once more, and the focus goes to the name when it works", async () => {
  const real = api.status;
  let fail!: () => void;
  let pass!: () => void;
  const ask = vi.spyOn(api, "status").mockImplementation((id) => new Promise((resolve, reject) => ((fail = () => reject(new Error("no"))), (pass = () => resolve(real(id))))));
  open("/status/survival");
  await act(async () => fail());
  screen.getByRole("heading", { name: "Status page" });
  screen.getByText("Specula cannot be reached. This page keeps trying.");
  const again = screen.getByRole("button", { name: "Try again" });
  again.focus();
  fireEvent.click(again);
  fireEvent.click(again);
  expect(again.getAttribute("aria-busy")).toBe("true");
  expect(ask).toHaveBeenCalledTimes(2);
  await act(async () => pass());
  const heading = await screen.findByRole("heading", { name: "Survival" });
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(heading));
});

test.each([60_000, -600_000])("with the backend %i ms ahead of this device it runs since a moment ago, and not in a minute", async (off) => {
  setClock(Date.now() + off);
  const status = (await api.status("survival"))!;
  vi.spyOn(api, "status").mockResolvedValue({ ...status, since: Date.now() + off });
  open("/status/survival");
  await screen.findByRole("heading", { name: "Survival" });
  expect(document.querySelector(".statusLead__more")!.textContent).toMatch(/^Started \d+ seconds? ago$/);
});

test("the preview's time is this device's own, whatever the backend's clock says", async () => {
  setClock(Date.now() - 600_000);
  const status = (await api.status("survival"))!;
  render(<LocaleContext value={{ locale: "en" }}><MemoryRouter><StatusView preview id="survival" status={{ ...status, since: Date.now() - 300_000 }} /></MemoryRouter></LocaleContext>);
  expect(document.querySelector(".statusLead__more")!.textContent).toBe("Started 5 minutes ago");
});

test("own texts replace the heading, whatever the server is called", async () => {
  const status = (await api.status("survival"))!;
  vi.spyOn(api, "status").mockResolvedValue({ ...status, name: "$& {{x}}", texts: { ...status.texts, en: { heading: "Hello {server}", intro: "{{y}}" } } });
  open("/status/survival");
  await screen.findByRole("heading", { name: "Hello $& {{x}}" });
  screen.getByText("{{y}}");
  screen.getAllByText("$& {{x}} is online");
});

test("a server's own icon stands in the place of the state's icon, with a dot only while it is online without maintenance", async () => {
  as("");
  const status = (await api.status("survival"))!;
  const ask = vi.spyOn(api, "status");
  const shown = async (answer: typeof status) => {
    cleanup();
    ask.mockResolvedValue(answer);
    open("/status/survival");
    await screen.findByRole("heading", { name: "Survival" });
    const lead = document.querySelector(".statusLead")!;
    return [lead.querySelector(".beyAvatar img")?.getAttribute("src") ?? null, lead.querySelector(".outcome__icon") !== null, lead.querySelector(".beyAvatar__status--online") !== null];
  };
  for (const [state, dot] of [[{}, true], [{ online: false }, false], [{ maintenance: true as const }, false], [{ online: false, maintenance: true as const }, false]] as const) {
    expect(await shown({ ...status, ...state })).toEqual([SAMPLE_ICON, false, dot]);
    expect(await shown({ ...status, ...state, icon: null })).toEqual([null, true, false]);
    expect(document.querySelector(".statusLead .beyAvatar")).toBeNull();
  }
  // One that does not load leaves the letters, not the state's icon.
  await shown(status);
  fireEvent.error(document.querySelector(".statusLead img")!);
  expect(document.querySelector(".statusLead .beyAvatar")!.textContent).toBe("S");
});

test("the page takes the server's accent and gives it back", async () => {
  const status = (await api.status("survival"))!;
  vi.spyOn(api, "status").mockResolvedValue({ ...status, accent: "#8b5ef4" });
  const { unmount } = open("/status/survival");
  await screen.findByRole("heading", { name: "Survival" });
  expect(usePublicAccent.getState().accent).toBe("#8b5ef4");
  unmount();
  expect(usePublicAccent.getState().accent).toBeNull();
});
