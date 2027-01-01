import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";
import PlayerFace from "./PlayerFace";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("an open page drops the real faces once they are switched off, and asks for them again once they are on, also for one that had failed", async () => {
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  vi.spyOn(api, "face").mockImplementation((name) => `/api/faces/${name}`);
  localStorage.setItem("specula-sample-session", "admin");
  render(<MemoryRouter initialEntries={["/servers/survival/players"]} useTransitions={false}><App /></MemoryRouter>);
  await screen.findByRole("heading", { name: "Whitelist" });
  const pictures = () => [...document.querySelectorAll(".playerFace img")].map((one) => one.getAttribute("src"));
  const drawn = () => document.querySelectorAll(".playerFace svg").length;
  const all = pictures();
  expect([all.length > 2, drawn()]).toEqual([true, 0]);
  fireEvent.error(document.querySelector(".playerFace img")!);
  expect([pictures().length, drawn()]).toEqual([all.length - 1, 1]);
  await act(() => api.saveCalls({ skins: false }));
  expect([pictures(), drawn()]).toEqual([[], all.length]);
  await act(() => api.saveCalls({ skins: true }));
  expect([pictures(), drawn()]).toEqual([all, 0]);
});

/** Faces that are not there yet. asked: each time one is looked for again, answer with its onload or onerror. */
function missing(count = 1) {
  vi.useFakeTimers();
  const asked: { src: string; onload(): void; onerror(): void }[] = [];
  vi.stubGlobal("Image", class { onload() {} onerror() {} src = ""; constructor() { asked.push(this); } });
  let hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  const list = (names: string[]) => <>{names.map((name) => <PlayerFace key={name} name={name} src={`/api/faces/${name}`} />)}</>;
  const { container, rerender } = render(list(Array.from({ length: count }, (_, i) => `Player${i}`)));
  for (const picture of container.querySelectorAll("img")) fireEvent.error(picture);
  return {
    asked,
    show: (names: string[]) => rerender(list(names)),
    look: (on: boolean) => ((hidden = !on), document.dispatchEvent(new Event("visibilitychange"))),
    pass: (ms: number) => act(() => void vi.advanceTimersByTime(ms)),
    pictures: () => [...container.querySelectorAll("img")].map((one) => one.getAttribute("src")),
    drawn: () => container.querySelectorAll("svg").length,
  };
}

test("a face that is fetched only now shows by itself, and until then the drawn one stays without a flicker", () => {
  vi.spyOn(Math, "random").mockReturnValue(0);
  const { asked, pass, pictures, drawn } = missing();
  pass(2999);
  expect(asked.length).toBe(0);
  pass(1);
  expect([asked.map(({ src }) => src), pictures(), drawn()]).toEqual([["/api/faces/Player0"], [], 1]);
  asked[0].onerror();
  pass(10_000);
  expect([asked.length, pictures(), drawn()]).toEqual([2, [], 1]);
  act(() => asked[1].onload());
  expect([pictures(), drawn()]).toEqual([["/api/faces/Player0"], 0]);
  pass(600_000);
  expect(asked.length).toBe(2);
});

test("it stops after three more tries, and at once when the row is gone", () => {
  const { asked, pass, show } = missing(2);
  for (let i = 0; i < 3; i++) {
    pass(60_000);
    for (const one of asked.slice(-2)) one.onerror();
  }
  pass(600_000);
  expect(asked.length).toBe(6);
  show(["Player2"]);
  fireEvent.error(document.querySelector("img")!);
  pass(6000);
  expect(asked.length).toBe(7);
  // Its answer comes after the row left.
  show([]);
  asked[6].onerror();
  pass(600_000);
  expect(asked.length).toBe(7);
});

test("200 without a face do not ask in the same moment", () => {
  const { asked, pass } = missing(200);
  let most = 0;
  for (let i = 0; i < 60; i++) {
    const before = asked.length;
    pass(100);
    most = Math.max(most, asked.length - before);
  }
  expect(asked.length).toBe(200);
  expect(most).toBeLessThan(40);
});

test("a hidden tab asks for none, and goes on once someone looks at it", () => {
  const { asked, pass, look } = missing(2);
  look(false);
  pass(600_000);
  expect(asked.length).toBe(0);
  look(true);
  expect(asked.length).toBe(0);
  pass(6000);
  expect(asked.length).toBe(2);
  // Hidden while the answer is on its way.
  look(false);
  for (const one of asked) one.onerror();
  pass(600_000);
  expect(asked.length).toBe(2);
  look(true);
  pass(20_000);
  expect(asked.length).toBe(4);
});
