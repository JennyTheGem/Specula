/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { barColor, GREEN, pageTokens, solidOf } from "./accent";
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

test("every accent is readable: white on its fill, and its solid on the ground", () => {
  const share = Number(rule(":root .serverTile.beyAvatar .beyAvatar__face").match(/var\(--bey-avatar-tone\) (\d+)%, var\(--color-pure-black\)/)?.[1]) / 100;
  for (const accent of [GREEN, "#ffffff", "#000000", "#ffee00", "#0000ff", "#ff0000", "#00ff00", "#0a0010"]) {
    const drawn = channels(solidOf(accent));
    expect(contrast(drawn.map((c) => c * share), [255, 255, 255]), accent).toBeGreaterThan(4.5);
    expect(contrast(drawn, channels("#110f13")), accent).toBeGreaterThan(4.5);
    expect(contrast(drawn, [255, 255, 255]), accent).toBeGreaterThan(3);
  }
});

test("a server's accent wins, Specula's green too, and the tiles without a colour keep theirs", () => {
  const own = pageTokens("#cc1aec", null);
  const open = pageTokens("#cc1aec", "#0000ff");
  expect(open["--color-accent-solid"]).not.toBe(own["--color-accent-solid"]);
  expect(open["--color-chart-3"]).toBe(own["--color-chart-3"]);
  expect(open["--color-chart-1"]).toBe(solidOf("#cc1aec"));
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
  expect(solid()).toContain(solidOf("#8b5ef4"));
  await act(() => api.saveSettings("creative", { general: { accent: "#0000ff" } }));
  expect(solid()).toContain(solidOf("#0000ff"));
  fireEvent.click(link);
  await screen.findByRole("heading", { name: "Servers" });
  expect(solid()).toContain(solidOf("#cc1aec"));
  // Its tiles keep the colour: the nav's and the row's.
  const tiles = [...document.querySelectorAll<HTMLElement>(".serverTile")];
  expect(tiles.map((tile) => tile.style.getPropertyValue("--bey-avatar-tone"))).toEqual([solidOf("#0000ff"), solidOf("#0000ff")]);
  await act(() => api.saveSettings("creative", { general: { accent: "#8b5ef4" } }));
});

test("the colour is there at once, and native controls take it", () => {
  expect(rule(":root")).toContain("transition: none;");
  expect(rule(":root")).toContain("accent-color: var(--color-accent-solid);");
});

test("the browser's bar gets a plain colour, and starts with the default one", () => {
  for (const accent of [null, "#ffffff", "#000000", "#0000ff"]) expect(barColor(accent)).toMatch(/^#[0-9a-f]{6}$/);
  expect(readFileSync(join(import.meta.dirname, "../index.html"), "utf8")).toContain(`name="theme-color" content="${barColor(null)}"`);
});

test("the browser's bar, the server switcher and a server without a colour", async () => {
  const meta = document.head.appendChild(Object.assign(document.createElement("meta"), { name: "theme-color" }));
  setLook({ accent: "#cc1aec" });
  render(<MemoryRouter initialEntries={["/servers/creative"]}><App /></MemoryRouter>);
  const picker = await screen.findByRole("combobox", { name: "Server" });
  expect(meta.content).toBe(barColor("#8b5ef4"));
  expect(picker.querySelector<HTMLElement>(".serverTile")?.style.getPropertyValue("--bey-avatar-tone")).toBe(solidOf("#8b5ef4"));
  fireEvent.click(screen.getByRole("link", { name: /^Survival/ }));
  expect(meta.content).toBe(barColor("#cc1aec"));
  expect(solid()).toContain(solidOf("#cc1aec"));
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
