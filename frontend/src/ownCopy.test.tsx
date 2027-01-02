import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "./api";
import App from "./App";
import i18n from "./i18n";
import { useStore } from "./store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = async (name: string) => {
  localStorage.setItem("specula-sample-session", name);
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers"] })} useTransitions={false} />);
  await waitFor(() => expect(useStore.getState().loaded).toBe(true));
};
const press = () => act(() => dev!.triggers.copyFails.run());
const notice = () => screen.queryByText(/could not copy its own database/)?.textContent;

test("an admin for all servers sees why no copy was made until one works, and the log has it once", async () => {
  await open("admin");
  expect(notice()).toBeUndefined();
  for (const what of [/some room on the disk/, /its data folder/, /older copies/, /its log says why/]) {
    press();
    expect(notice()).toMatch(what);
  }
  press();
  await waitFor(() => expect(notice()).toBeUndefined());
  expect((await api.activity({})).entries.filter(({ kind }) => kind === "ownCopyFailed")).toHaveLength(1);
});

test("nobody else sees it", async () => {
  for (const name of ["nora", "mira", "jonas"]) {
    await open(name);
    press();
    expect([notice(), useStore.getState().ownCopy]).toEqual([undefined, null]);
    cleanup();
    dev!.reset();
    useStore.setState({ loaded: false });
  }
});
