/// <reference types="node" />
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "./App";
import i18n from "./i18n";
import { cleanLook, DEFAULT_LOOK, setLook } from "./look";
import { useStore } from "./store";

const file = (path: string) => readFileSync(join(import.meta.dirname, path), "utf8");
const root = document.documentElement;

// A system that prefers light, there before the app's files load: it is never asked.
const lightSystem = vi.hoisted(() => {
  const media = (query: string) => ({ matches: query.includes("light"), addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("matchMedia", media);
  return media;
});

beforeEach(async () => {
  vi.stubGlobal("matchMedia", lightSystem);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  useStore.setState({ session: null });
});
afterEach(() => {
  cleanup();
  act(() => setLook(DEFAULT_LOOK));
  localStorage.removeItem("specula-look");
  root.classList.remove("light");
  document.head.replaceChildren();
  vi.unstubAllGlobals();
});

test("a stored look that does not fit falls back, value by value", () => {
  expect(cleanLook({ theme: "light", accent: "#8B5EF4", light: false, glass: 0.4 })).toEqual({ theme: "light", accent: "#8B5EF4", light: false, glass: 0.4 });
  expect(cleanLook({ theme: "system", accent: "red;}", light: "no", glass: NaN })).toEqual(DEFAULT_LOOK);
  expect(cleanLook({ accent: "#fff", light: false, glass: 7 })).toEqual({ ...DEFAULT_LOOK, light: false });
  for (const theme of [undefined, null, true, "LIGHT", "light ", ["light"], {}]) expect(cleanLook({ theme }).theme).toBe("dark");
  expect(cleanLook(null)).toEqual(DEFAULT_LOOK);
});

test("dark until someone picks light, whatever the system prefers, and Reset goes back", async () => {
  const meta = document.head.appendChild(Object.assign(document.createElement("meta"), { name: "color-scheme", content: "dark" }));
  render(<MemoryRouter initialEntries={["/settings"]}><App /></MemoryRouter>);
  const light = await screen.findByRole("radio", { name: "Light" });
  expect(screen.getAllByRole("radio").map((option) => option.textContent)).toEqual(["Dark", "Light"]);
  expect(screen.getByRole("radio", { name: "Dark" }).getAttribute("aria-checked")).toBe("true");
  expect(root.classList.contains("light")).toBe(false);

  light.focus();
  fireEvent.click(light);
  expect(root.classList.contains("light")).toBe(true);
  expect(root.hasAttribute("data-switching")).toBe(false);
  expect(meta.content).toBe("light");
  expect(document.activeElement).toBe(light);
  expect(cleanLook(JSON.parse(localStorage.getItem("specula-look")!)).theme).toBe("light");

  fireEvent.click(screen.getByRole("button", { name: i18n.t("settings.reset") }));
  expect(root.classList.contains("light")).toBe(false);
  expect(meta.content).toBe("dark");
});

test("the script before the first paint takes light only as it is stored, and survives nonsense", () => {
  const boot = () => {
    root.classList.remove("light");
    document.head.innerHTML = '<meta name="color-scheme" content="dark"><meta name="theme-color" content="#13231e">';
    new Function(file("../public/theme.js"))();
    return [root.classList.contains("light"), document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')!.content];
  };
  expect(boot()).toEqual([false, "dark"]);
  for (const stored of ["null", "{", "7", '"light"', '{"theme":"dark"}', '{"theme":"system"}', '{"theme":["light"]}', '{"light":true}']) {
    localStorage.setItem("specula-look", stored);
    expect(boot(), stored).toEqual([false, "dark"]);
  }
  localStorage.setItem("specula-look", '{"theme":"light"}');
  expect(boot()).toEqual([true, "light"]);
  const html = file("../index.html");
  expect(html.indexOf("/theme.js")).toBeGreaterThan(html.indexOf('name="theme-color"'));
  expect(html.indexOf("/theme.js")).toBeLessThan(html.indexOf("</head>"));
});

test("no colour of BeyondUI's light theme is left without one of Specula's own", () => {
  const tokens = (css: string, selector: string) => {
    const body = css.slice(css.indexOf(`\n${selector} {`)).split("\n}")[0].replace(/\/\*[\s\S]*?\*\//g, "");
    return new Map([...body.matchAll(/\n\s*(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value]));
  };
  const theirs = tokens(file("components/beyond/index.css").replaceAll("\r\n", "\n"), ".light");
  const ours = tokens(file("app.css").replaceAll("\r\n", "\n"), ":root.light");
  expect(theirs.size).toBeGreaterThan(30);
  expect([...theirs.keys()].filter((name) => !ours.has(name))).toEqual([]);
  const same = [...theirs].filter(([name, value]) => /#|rgb/.test(value) && ours.get(name) === value);
  expect(same).toEqual([]);
});
