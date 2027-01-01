/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { testIcon } from "../../shared/testIcon.ts";
import { api, dev } from "./api";
import { SAMPLE_ICON } from "./api/sampleIcon";
import App from "./App";
import ServerTile from "./components/ServerTile";
import { drawIcon } from "./drawIcon";
import i18n from "./i18n";
import { useStore } from "./store";

vi.mock("./drawIcon", () => ({ drawIcon: vi.fn() }));

const as = (name: string) => localStorage.setItem("specula-sample-session", name && JSON.stringify({ name, typedAt: Date.now() }));

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  as("admin");
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (path: string) => render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />);
/** What a tile shows: the address of its picture, or its letters. */
const shownIn = (tile: Element | null | undefined) => tile?.querySelector("img")?.getAttribute("src") ?? tile?.textContent;
const tileOf = (name: string, inside: string) => shownIn([...document.querySelectorAll(inside)].find((row) => row.textContent?.includes(name))?.querySelector(".beyAvatar"));

test("a tile shows the icon, and its letters without one, for a broken one and for an address from elsewhere", () => {
  const tile = (icon: string | null) => <ServerTile server={{ name: "Survival", accent: "#ffee00", icon }} />;
  const { container, rerender } = render(tile(SAMPLE_ICON));
  const shown = () => shownIn(container);
  expect(shown()).toBe(SAMPLE_ICON);
  expect(container.textContent).toBe("");
  fireEvent.error(container.querySelector("img")!);
  expect([shown(), container.querySelector(".serverTile")]).toEqual(["S", expect.anything()]);
  rerender(tile("/api/servers/survival/icon"));
  expect(shown()).toBe("/api/servers/survival/icon");
  for (const icon of [null, "", "https://example.org/a.png", "//example.org/a.png", "javascript:alert(1)", "data:image/svg+xml;base64,PHN2Zy8+", "data:image/png;base64,AAAA", "data:text/html,x", " /api/icon"]) {
    rerender(tile(icon));
    expect([icon, shown(), container.querySelector("img")]).toEqual([icon, "S", null]);
  }
});

test("a picture that failed comes back by itself, and its letters stay until it is there", () => {
  vi.useFakeTimers();
  const asked: { src: string; onload: () => void }[] = [];
  vi.stubGlobal("Image", class { src = ""; onload = () => {}; constructor() { asked.push(this); } });
  const tile = (icon: string | null) => <ServerTile server={{ name: "Survival", accent: null, icon }} />;
  const { container, rerender, unmount } = render(tile("/api/icon-1"));
  const fail = () => fireEvent.error(container.querySelector("img")!);
  const wait = (seconds: number) => act(() => void vi.advanceTimersByTime(seconds * 1000));
  wait(60);
  expect(asked).toEqual([]);
  fail();
  wait(30);
  expect([shownIn(container), asked.map(({ src }) => src)]).toEqual(["S", ["/api/icon-1", "/api/icon-1"]]);
  act(() => asked[1].onload());
  expect(shownIn(container)).toBe("/api/icon-1");
  wait(60);
  expect(asked).toHaveLength(2);

  // The one it waited for is no longer the server's.
  fail();
  wait(15);
  rerender(tile("/api/icon-2"));
  fail();
  act(() => asked[2].onload());
  expect(shownIn(container)).toBe("S");
  unmount();
  wait(60);
  expect(asked).toHaveLength(3);
});

const css = readFileSync(join(import.meta.dirname, "app.css"), "utf8").replaceAll("\r\n", "\n");
test.each([
  ["fills its tile from the first frame, also inside a button of the nav", ":root .iconTile.beyAvatar .beyAvatar__image {", ["inline-size: 100%;", "block-size: 100%;", "opacity: 1;", "transition: none;"]],
  ["stands on a ground without the accent", ':root .iconTile.beyAvatar:not([data-image="error"]) .beyAvatar__face {', ["background-color: color-mix(in srgb, var(--color-foreground) 8%, var(--pane));"]],
  ["has a line inside its edge", '.iconTile:not([data-image="error"]) > .beyAvatar__face::after {', ["position: absolute;", "inset: 0;", "border: 1px solid var(--surface-border);", 'content: "";']],
  ["has no second line in forced colours", "@media (forced-colors: active) {\n  .iconTile > .beyAvatar__face::after {", ["display: none;"]],
  ["never shimmers", ".iconTile .beyAvatar__skeleton {", ["display: none;"]],
  ["keeps hard pixels where it is drawn bigger", "@media (min-resolution: 2dppx) {\n  .iconTile.beyAvatar--lg .beyAvatar__image {", ["image-rendering: pixelated;"]],
])("the picture %s", (_what, selector, lines) => {
  const rule = css.split(`\n${selector}`)[1]?.split("}")[0];
  for (const line of lines) expect(rule).toContain(line);
});

test.each(["admin", "mira", "jonas"])("%s sees the saved icon in the nav, the picker and the list, live, and never a draft", async (name) => {
  as(name);
  open("/servers");
  await vi.waitFor(() => expect(tileOf("Survival", ".navServer")).toBe(SAMPLE_ICON));
  const both = () => [tileOf("Survival", ".navServer"), tileOf("Survival", ".serverList .beyListRow")];
  expect(both()).toEqual([SAMPLE_ICON, SAMPLE_ICON]);
  if (name !== "jonas") expect(tileOf("Creative", ".navServer")).toBe("C");

  // An admin in another tab. The server runs, so its restart still waits.
  const save = (icon: string | null) =>
    act(async () => {
      as("admin");
      const saved = api.saveSettings("survival", { game: { icon } });
      await saved.catch(() => {});
      as(name);
      return saved;
    });
  await save(null);
  expect(useStore.getState().servers[0]).toMatchObject({ icon: null, restartNeeded: true });
  expect(both()).toEqual(["S", "S"]);
  await expect(save("https://example.org/a.png")).rejects.toThrow("icon is not valid");
  expect(both()).toEqual(["S", "S"]);
  await save(testIcon());
  expect(both()).toEqual([testIcon(), testIcon()]);
});

test("a picture picked or removed in the settings changes the tiles once it is saved, and a failed save leaves them", async () => {
  open("/servers/survival/settings/minecraft");
  const all = () => [tileOf("Survival", ".navServer"), tileOf("Survival", ".beyAppShell__header")];
  const preview = () => screen.queryByRole("img", { name: "Server icon" })?.getAttribute("src");
  fireEvent.click(await screen.findByRole("button", { name: "Remove the server icon" }));
  expect(preview()).toBeUndefined();
  expect(all()).toEqual([SAMPLE_ICON, SAMPLE_ICON]);
  const save = vi.spyOn(api, "saveSettings").mockRejectedValueOnce(new Error("no"));
  const press = () => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Save" })));
  await press();
  expect(save).toHaveBeenCalledOnce();
  expect(all()).toEqual([SAMPLE_ICON, SAMPLE_ICON]);
  await press();
  await vi.waitFor(() => expect(all()).toEqual(["S", "S"]));
  expect(preview()).toBeUndefined();

  vi.mocked(drawIcon).mockResolvedValue(testIcon());
  const input = document.querySelector(".iconField input")!;
  await act(async () => void fireEvent.change(input, { target: { files: [new File(["x"], "sheep.png")] } }));
  await vi.waitFor(() => expect(preview()).toBe(testIcon()));
  expect(all()).toEqual(["S", "S"]);
  await press();
  await vi.waitFor(() => expect(all()).toEqual([testIcon(), testIcon()]));
  expect(preview()).toBe(testIcon());
});

test("the public pages show it, and one that is off or over gives no icon", async () => {
  const head = () => shownIn(document.querySelector(".joinHead .beyAvatar"));
  dev!.publicPage("reportPage", "survival");
  as("");
  const answer = await api.requestJoin(dev!.link("asks", "survival"), "Waldkauz", "Hello");
  if (typeof answer === "string") throw new Error(answer);
  const pages = ["/join/demo", `/join/answer/${answer.answer}`, "/report/survival"];
  const look = async (shown: string) => {
    for (const page of pages) {
      open(page);
      await vi.waitFor(() => expect([page, head()]).toEqual([page, shown]), 3000);
      cleanup();
    }
  };
  await look(SAMPLE_ICON);
  as("admin");
  await api.saveSettings("survival", { game: { icon: null } });
  as("");
  await look("S");

  as("admin");
  await api.saveSettings("survival", { game: { icon: testIcon() }, report: { public: false } });
  as("");
  const closed = [await api.reportPage("survival"), await api.invite("used"), await api.invite("no-such-link"), await api.joinAnswer("no-such-answer")];
  expect(closed).toEqual([null, { status: "used" }, { status: "expired" }, null]);
  expect([(await api.status("survival"))!.icon, await api.map("survival")]).toEqual([testIcon(), null]);
  as("admin");
  await api.saveSettings("survival", { status: { public: false }, map: { public: true } });
  as("");
  expect([await api.status("survival"), (await api.map("survival"))!.icon]).toEqual([null, testIcon()]);
});
