import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";

let resized: () => void;
let width = 0;

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("ResizeObserver", class {
    changed: () => void;
    constructor(changed: () => void) {
      this.changed = changed;
    }
    observe(box: Element) {
      if (box.matches("main")) resized = this.changed;
    }
    unobserve() {}
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => width);
  await i18n.changeLanguage("en");
  localStorage.clear();
  localStorage.setItem("specula-sample-session", "admin");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  document.documentElement.style.fontSize = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = () => render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers"] })} useTransitions={false} />);

test("the nav starts open, folded once stays folded", async () => {
  vi.stubGlobal("innerWidth", 1024);
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Collapse sidebar" }));
  await screen.findByRole("button", { name: "Expand sidebar" });
  cleanup();
  open();
  await screen.findByRole("button", { name: "Expand sidebar" });
});

test("on a small tablet it starts folded", async () => {
  vi.stubGlobal("innerWidth", 1023);
  open();
  await screen.findByRole("button", { name: "Expand sidebar" });
});

test("the dashboard gets its columns by the room beside the nav", async () => {
  width = 1144;
  open();
  await screen.findByRole("button", { name: /sidebar/ });
  const roomy = () => document.querySelector("[data-roomy]") !== null;
  expect(roomy()).toBe(true);
  width = 1143;
  resized();
  expect(roomy()).toBe(false);

  // Bigger text needs more room.
  document.documentElement.style.fontSize = "24px";
  width = 1715;
  resized();
  expect(roomy()).toBe(false);
  width = 1716;
  resized();
  expect(roomy()).toBe(true);
});
