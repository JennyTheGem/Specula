import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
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
