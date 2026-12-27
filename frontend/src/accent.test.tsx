/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { barColor, CHARTS, drawnAccent, GREEN, isRed, pageTokens, solidOf, type Theme } from "./accent";
import { api, type ServerEvent } from "./api";
import { createSampleApi } from "./api/sample";
import { createSampleDev } from "./api/sampleDev";
import App from "./App";
import AccentField from "./components/settings/AccentField";
import i18n from "./i18n";
import { DEFAULT_LOOK, setLook } from "./look";
import { useStore } from "./store";

const as = (name: string) => localStorage.setItem("specula-sample-session", name);
const solid = () => document.documentElement.style.getPropertyValue("--color-accent-solid");

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  as("admin");
  useStore.setState({ session: null });
});
afterEach(() => {
  cleanup();
  act(() => setLook(DEFAULT_LOOK));
  vi.unstubAllGlobals();
});

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (rgb: number[]) => rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a: number[], b: number[]) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);

const css = readFileSync(join(import.meta.dirname, "app.css"), "utf8");
/** The block of the first rule that starts with this selector. */
const rule = (selector: string) => css.slice(css.indexOf(`\n${selector} {`)).split("}")[0];

/** The value of a token in one of the two :root rules of app.css. */
const token = (theme: Theme, name: string) => rule(theme === "light" ? ":root.light" : ":root").match(new RegExp(`\\n  ${name}: ([^;]+);`))![1];

test.each<Theme>(["dark", "light"])("every accent is readable in %s mode: white on its fill, and its solid on the ground", (theme) => {
  expect(rule(":root .serverTile.beyAvatar .beyAvatar__face")).toContain("var(--bey-avatar-tone) var(--accent-depth), var(--color-pure-black)");
  const share = parseFloat(token(theme, "--accent-depth")) / 100;
  for (const accent of [GREEN, "#ffffff", "#000000", "#ffee00", "#0000ff", "#ff0000", "#00ff00", "#0a0010", "#88aaff"]) {
    const drawn = channels(solidOf(accent, theme));
    expect(contrast(drawn.map((c) => c * share), [255, 255, 255]), accent).toBeGreaterThan(4.5);
    expect(contrast(drawn, channels(token(theme, "--color-background"))), accent).toBeGreaterThan(theme === "light" ? 5.4 : 4.5);
    expect(contrast(drawn, [255, 255, 255]), accent).toBeGreaterThan(3);
  }
  // A readable colour stays as it was picked, on the light ground too.
  expect(solidOf("#0000ff", "light")).toBe("#0000ff");
  // Black gets a little lighter, or a pressed button could not get darker.
  expect(solidOf("#000000", "light")).not.toBe("#000000");
});

test("app.css and accent.ts start with the same colours", () => {
  for (const theme of ["dark", "light"] as const) expect(token(theme, "--color-accent-solid")).toBe(solidOf(null, theme));
  expect([2, 3, 4, 5, 6].map((n) => token("light", `--color-chart-${n}`))).toEqual([...CHARTS.values()].slice(1));
});

test("an accent brings a value for each mode, and none of BeyondUI's light ones", () => {
  const lights = (tokens: Partial<Record<string, string>>) => Object.values(tokens).map((value) => value!.match(/^light-dark\((#\w+), #\w+\)$/)?.[1]);
  for (const accent of ["#cc1aec", "#ffee00", "#0000ff", "#00a888", "#0aac23"]) {
    const drawn = lights(pageTokens(accent, null));
    expect(drawn).not.toContain(undefined);
    for (const theirs of ["#a315bd", "#00806a", "#1f66b8", "#946200", "#c2346f", "#0a7d1c"]) expect(drawn).not.toContain(theirs);
  }
});

test("a server's accent wins, Specula's green too, and the tiles without a colour keep theirs", () => {
  const own = pageTokens("#cc1aec", null);
  const open = pageTokens("#cc1aec", "#0000ff");
  expect(open["--color-accent-solid"]).not.toBe(own["--color-accent-solid"]);
  expect(open["--color-chart-3"]).toBe(own["--color-chart-3"]);
  expect(open["--color-chart-1"]).toBe(drawnAccent("#cc1aec"));
  expect(pageTokens("#cc1aec", GREEN)["--color-accent-solid"]).toBeUndefined();
});

test("the sample takes only #rrggbb or null, from admins, and a helper sees it", async () => {
  const sample = createSampleApi();
  const save = (id: string, accent: string | null) => sample.saveSettings(id, { general: { accent } });
  await save("survival", "#ffee00");
  for (const bad of ["red", "#fff", "#ffee00;}", "", undefined]) await expect(save("survival", bad as string)).rejects.toThrow("accent is not valid");
  for (const name of ["mira", "jonas"]) {
    as(name);
    await expect(save("survival", null)).rejects.toThrow("Not allowed");
  }
  const seen: ServerEvent[] = [];
  const stop = sample.connect((event) => seen.push(event));
  stop();
  expect(seen.flatMap((e) => (e.type === "server" ? [[e.server.id, e.server.accent]] : []))).toEqual([["survival", "#ffee00"]]);
});

test("the open server colours the app, another page gets the personal accent back", async () => {
  setLook({ accent: "#cc1aec" });
  render(<MemoryRouter initialEntries={["/servers/creative/players"]}><App /></MemoryRouter>);
  const link = await screen.findByRole("link", { name: "All servers" });
  expect(solid()).toBe(drawnAccent("#8b5ef4"));
  await act(() => api.saveSettings("creative", { general: { accent: "#0000ff" } }));
  expect(solid()).toBe(drawnAccent("#0000ff"));
  fireEvent.click(link);
  await screen.findByRole("heading", { name: "Servers" });
  expect(solid()).toBe(drawnAccent("#cc1aec"));
  // Its tiles keep the colour: the nav's and the row's.
  const tiles = [...document.querySelectorAll<HTMLElement>(".serverTile")];
  expect(tiles.map((tile) => tile.style.getPropertyValue("--bey-avatar-tone"))).toEqual([drawnAccent("#0000ff"), drawnAccent("#0000ff")]);
  await act(() => api.saveSettings("creative", { general: { accent: "#8b5ef4" } }));
});

test("the colour is there at once, and native controls take it", () => {
  expect(rule(":root")).toContain("transition: none;");
  expect(rule(":root")).toContain("accent-color: var(--color-accent-solid);");
});

test("the browser's bar gets a plain colour, and starts with the default one", () => {
  for (const theme of ["dark", "light"] as const) for (const accent of [null, "#ffffff", "#000000", "#0000ff"]) expect(barColor(accent, theme)).toMatch(/^#[0-9a-f]{6}$/);
  expect(readFileSync(join(import.meta.dirname, "../index.html"), "utf8")).toContain(`name="theme-color" content="${barColor(null, "dark")}"`);
  expect(readFileSync(join(import.meta.dirname, "../public/theme.js"), "utf8")).toContain(`content = "${barColor(null, "light")}"`);
});

test("the browser's bar, the server switcher and a server without a colour", async () => {
  const meta = document.head.appendChild(Object.assign(document.createElement("meta"), { name: "theme-color" }));
  setLook({ accent: "#cc1aec" });
  render(<MemoryRouter initialEntries={["/servers/creative"]}><App /></MemoryRouter>);
  const picker = await screen.findByRole("combobox", { name: "Server" });
  expect(meta.content).toBe(barColor("#8b5ef4", "dark"));
  expect(picker.querySelector<HTMLElement>(".serverTile")?.style.getPropertyValue("--bey-avatar-tone")).toBe(drawnAccent("#8b5ef4"));
  fireEvent.click(screen.getByRole("link", { name: /^Survival/ }));
  expect(meta.content).toBe(barColor("#cc1aec", "dark"));
  expect(solid()).toBe(drawnAccent("#cc1aec"));
  act(() => setLook({ theme: "light" }));
  expect(meta.content).toBe(barColor("#cc1aec", "light"));
  meta.remove();
});

test("the dev trigger goes through other colours and back to none", () => {
  const { dev } = createSampleDev();
  const survival = () => dev.servers().find((server) => server.id === "survival")!;
  const seen = [survival().accent];
  do {
    dev.triggers.accent.run(survival());
    seen.push(survival().accent);
  } while (survival().accent !== null && seen.length < 20);
  expect(seen).toEqual([null, "#ffee00", "#ffffff", "#000000", "#0000ff", null]);
});

test("only accents that read as red count as red", () => {
  expect(["#ff0000", "#c62828", "#EF4444", "#8b1a1a", "#e0483a"].filter((accent) => !isRed(accent))).toEqual([]);
  expect([null, GREEN, "#cc1aec", "#2b7fd6", "#d28e05", "#ffee00", "#ffffff", "#000000", "#8a8080"].filter(isRed)).toEqual([]);
});

test("a server's field can take the very colour someone has already, and give it up without losing focus", async () => {
  let value: string | null = null;
  function Form() {
    const [accent, setAccent] = useState<string | null>(null);
    value = accent;
    return <AccentField value={accent} onChange={setAccent} />;
  }
  render(<Form />);
  const none = screen.getByRole("button", { name: "None, use my own" });
  expect(none.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(screen.getByRole("button", { name: /^Accent colour/ }));
  fireEvent.click(await screen.findByRole("radio", { name: "Specula green" }));
  expect(value).toBe(GREEN);
  none.focus();
  fireEvent.click(none);
  expect(value).toBeNull();
  expect(document.activeElement).toBe(none);
});
