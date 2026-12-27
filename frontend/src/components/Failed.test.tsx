import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";
import Loading from "./Loading";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false, lost: false });
});
afterEach(() => {
  cleanup();
  dev!.setAnswers({ fail: false, slow: false });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = () => render(<MemoryRouter initialEntries={["/servers/survival"]}><App /></MemoryRouter>);
const again = () => screen.findByRole("button", { name: "Try again" });

test("Specula does not answer at the start: it says so, never asks for a sign in, and tries again", async () => {
  const session = vi.spyOn(api, "session").mockRejectedValue(new Error("down"));
  open();
  await screen.findByRole("heading", { name: "Could not reach Specula" });
  const button = await again();
  let answer!: (session: Awaited<ReturnType<typeof api.session>>) => void;
  session.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  button.focus();
  fireEvent.click(button);
  expect(button.getAttribute("aria-busy")).toBe("true");
  await act(async () => answer(dev!.session()));
  await screen.findByRole("heading", { name: "Survival" });
});

test("no live data: the page says so instead of loading forever, and the button connects again", async () => {
  dev!.setAnswers({ fail: true });
  open();
  const button = await again();
  expect(screen.queryByRole("heading", { name: "This server does not exist" })).toBeNull();
  dev!.setAnswers({ fail: false });
  button.focus();
  fireEvent.click(button);
  const title = await screen.findByRole("heading", { name: "Survival" });
  await waitFor(() => expect(document.activeElement).toBe(title));
});

test("live data is lost later: the server list stays and says so, the button connects again", async () => {
  render(<MemoryRouter initialEntries={["/servers"]}><App /></MemoryRouter>);
  await screen.findByRole("link", { name: "Survival" });
  act(() => dev!.lose());
  const button = await again();
  screen.getByRole("link", { name: "Survival" });
  fireEvent.click(button);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
  expect(useStore.getState()).toMatchObject({ loaded: true, lost: false });
});

test("a skeleton that follows another goes on with it, one of its own starts hidden", () => {
  vi.spyOn(performance, "now").mockReturnValue(1e6);
  const delay = () => document.querySelector<HTMLElement>("div.loadingLook")!.style.animationDelay;
  const view = render(<Loading key="page" label="Loading">{null}</Loading>);
  expect(delay()).toBe("0ms");
  vi.mocked(performance.now).mockReturnValue(1e6 + 2000);
  view.rerender(<Loading key="part" label="Loading">{null}</Loading>);
  expect(delay()).toBe("-2000ms");
  view.unmount();
  vi.mocked(performance.now).mockReturnValue(1e6 + 5000);
  render(<Loading label="Loading">{null}</Loading>);
  expect(delay()).toBe("0ms");
});
