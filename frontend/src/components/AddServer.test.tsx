import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Signs in to the sample and opens a page. */
async function open(name: string, path = "/servers") {
  localStorage.setItem("specula-sample-session", JSON.stringify({ name, admin: name === "admin", typedAt: Date.now() }));
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />);
  await screen.findByRole("heading", { level: 1 });
}
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

test("a new server gets at least the memory it needs", async () => {
  await open("admin");
  await press("Add server");
  expect((await screen.findByRole("slider", { name: "Memory limit" })).getAttribute("aria-valuemin")).toBe("2");
});
