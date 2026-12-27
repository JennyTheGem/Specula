import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const open = (as: string) => {
  localStorage.setItem("specula-sample-session", as);
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers/survival/players"] })} useTransitions={false} />);
};
const pane = async (title: string) => {
  const box = within((await screen.findByRole("heading", { name: title })).closest("section")!);
  const field = box.getByLabelText<HTMLInputElement>(`Search in ${title}`);
  return { ...box, field, find: (text: string) => fireEvent.change(field, { target: { value: text } }), names: () => box.queryAllByRole("listitem").length };
};

test("every list searches by Minecraft and Discord name, on its own", async () => {
  open("admin");
  const white = await pane("Whitelist");
  const online = await pane("Playing now");
  const [all, playing] = [white.names(), online.names()];
  expect(all).toBeGreaterThan(1);
  white.find("  KUPFER ");
  expect(white.names()).toBe(1);
  white.getByText("Kupferkessel");
  expect(white.queryByText(/@/)).toBeNull();
  // Only the Discord name fits, so the row shows it.
  white.find("@kessel.k");
  white.getByText("Kupferkessel");
  white.getByText(/@kessel\.k/);
  white.getByText("1 player found");
  white.find("nobody here");
  expect(white.names()).toBe(0);
  white.getByText('Nobody matches "nobody here"');
  expect(online.names()).toBe(playing);
  fireEvent.click(white.getByRole("button", { name: "Clear the search" }));
  expect([white.names(), white.field.value]).toEqual([all, ""]);
});

test("requests: a helper searches them too, and an accepted last match leaves the field", async () => {
  open("jonas");
  const asks = await pane("Wants to join");
  const [first] = useStore.getState().servers[0].requests;
  asks.find(first.discord);
  expect(asks.names()).toBe(1);
  await act(async () => void fireEvent.click(asks.getByRole("button", { name: `Accept ${first.name}` })));
  await asks.findByText(`Nobody matches "${first.discord}"`);
  expect(asks.field.value).toBe(first.discord);
  expect(screen.queryByRole("heading", { name: "Whitelist" })).toBeNull();
});
