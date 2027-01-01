import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev, type Calls } from "../api";
import App from "../App";
import { toast } from "../components/beyond/primitives/toast";
import { getToasts } from "../components/beyond/primitives/toast/toastQueue";
import i18n from "../i18n";
import { useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], loaded: false, ended: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = async (as = "admin") => {
  localStorage.setItem("specula-sample-session", as);
  render(<MemoryRouter initialEntries={["/settings"]} useTransitions={false}><App /></MemoryRouter>);
  await screen.findByRole("heading", { name: "Settings" });
};
const SKINS = "Skins from Mojang";
const VERSIONS = "Look for a new version";
const flip = (name: string) => fireEvent.click(screen.getByRole("switch", { name }));
const isOn = (name: string) => screen.getByRole("switch", { name }).getAttribute("aria-checked");

/** Each save waits until the test answers it. */
function hold() {
  const real = api.saveCalls;
  const waiting: { pass: () => Promise<void>; fail: () => Promise<void> }[] = [];
  const spy = vi.spyOn(api, "saveCalls").mockImplementation((changes) => new Promise<Calls>((resolve, reject) => waiting.push({ pass: () => act(async () => resolve(await real(changes))), fail: () => act(async () => reject(new Error("no"))) })));
  return { spy, waiting };
}

test("an admin switches one off at once, it is saved and in the activity log, and the other stays", async () => {
  await open();
  await screen.findByRole("switch", { name: SKINS });
  expect([isOn(SKINS), isOn(VERSIONS)]).toEqual(["true", "true"]);
  const { waiting } = hold();
  flip(SKINS);
  expect([isOn(SKINS), isOn(VERSIONS)]).toEqual(["false", "true"]);
  await waiting[0].pass();
  expect([isOn(SKINS), await api.calls()]).toEqual(["false", { skins: false, versions: true }]);
  expect((await api.activity({})).entries[0]).toMatchObject({ kind: "callSwitched", call: "skins", on: false });
});

test("one that fails goes back, says so and can be tried again", async () => {
  await open();
  await screen.findByRole("switch", { name: VERSIONS });
  const { waiting } = hold();
  flip(VERSIONS);
  await waiting[0].fail();
  expect(isOn(VERSIONS)).toBe("true");
  expect(getToasts()).toMatchObject([{ message: "Look for a new version could not be changed. Try again.", actionLabel: "Try again" }]);
  act(() => getToasts()[0].action!());
  expect(isOn(VERSIONS)).toBe("false");
  await waiting[1].pass();
  expect([isOn(VERSIONS), (await api.calls()).versions]).toEqual(["false", false]);
});

test("the last press counts, and the calls go out one after the other", async () => {
  await open();
  await screen.findByRole("switch", { name: SKINS });
  const { spy, waiting } = hold();
  flip(SKINS);
  flip(SKINS);
  flip(VERSIONS);
  expect([isOn(SKINS), isOn(VERSIONS), spy.mock.calls.length]).toEqual(["true", "false", 1]);
  await waiting[0].pass();
  expect([isOn(SKINS), isOn(VERSIONS)]).toEqual(["true", "false"]);
  await waiting[1].pass();
  await waiting[2].pass();
  expect([isOn(SKINS), isOn(VERSIONS), await api.calls()]).toEqual(["true", "false", { skins: true, versions: false }]);
});

test("a change by someone else shows without a reload", async () => {
  await open();
  await screen.findByRole("switch", { name: SKINS });
  await act(() => api.saveCalls({ skins: false }));
  await vi.waitFor(() => expect(isOn(SKINS)).toBe("false"));
});

test("without an answer it says so, comes with the next try, and the focus stays in the section", async () => {
  vi.spyOn(api, "calls").mockRejectedValueOnce(new Error("no"));
  await open();
  const again = await screen.findByRole("button", { name: "Try again" });
  again.focus();
  fireEvent.click(again);
  await screen.findByRole("switch", { name: SKINS });
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Calls to others" })));
});

test.each(["nora", "mira", "jonas"])("%s, who does not manage the install, gets neither the switches nor the list, and nothing is asked", async (name) => {
  const asked = vi.spyOn(api, "calls");
  await open(name);
  screen.getByText("They only apply to this browser.");
  expect([screen.queryByText("Calls to others"), screen.queryByText("What you cannot turn off"), asked.mock.calls.length]).toEqual([null, null, 0]);
});

test.each([
  ["en", ["Names at Mojang", "Discord", "Let's Encrypt", "Docker Hub", "The Minecraft servers", /Paper, Purpur and many other server files also send usage numbers/, /^Specula collects no statistics about how you use it, and sends none about you or your players\./, /^Not built yet: /]],
  ["de", ["Namen bei Mojang", "Discord", "Let's Encrypt", "Docker Hub", "Die Minecraft-Server", /Paper, Purpur und viele andere Serverdateien schicken außerdem Nutzungszahlen/, /^Specula sammelt keine Statistik darüber, wie du es benutzt, und verschickt keine über dich oder deine Spieler\./, /^Noch nicht eingebaut: /]],
] as const)("what cannot be turned off is named (%s)", async (language, texts) => {
  await open();
  await act(() => i18n.changeLanguage(language));
  for (const text of texts) screen.getByText(text);
});
