import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";
import { getToasts, toast } from "./beyond/primitives/toast/toastQueue";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  // Nobody comes or goes on their own.
  vi.spyOn(Math, "random").mockReturnValue(0.99);
  await i18n.changeLanguage("en");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pane = (name: string) => within(screen.getByRole("heading", { name }).closest("section")!);
const open = async (as = "mira") => {
  localStorage.setItem("specula-sample-session", as);
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers/survival/players"] })} useTransitions={false} />);
  await screen.findByRole("heading", { name: "Playing now" });
};
const ask = async (name: string) => {
  fireEvent.click(pane("Playing now").getByRole("button", { name: `Ban ${name}` }));
  return within(await screen.findByRole("alertdialog", { name: `Ban ${name}?` }));
};

test("the box is there only with a known name, never ticked, and sends what was picked", async () => {
  const ban = vi.spyOn(api, "ban");
  await open();
  const box = (question: ReturnType<typeof within>) => question.queryByRole("checkbox", { name: /Discord/ });
  const without = await ask("TinkerTom");
  expect(box(without)).toBeNull();
  fireEvent.click(without.getByRole("button", { name: "Cancel" }));
  const question = await ask("Nachtfalter");
  question.getByText("Also ban @falter_n from the Discord server Mossfox & Friends");
  expect(box(question)!.getAttribute("aria-checked") ?? String((box(question) as HTMLInputElement).checked)).toBe("false");
  fireEvent.click(box(question)!);
  fireEvent.click(question.getByRole("button", { name: "Ban" }));
  await waitFor(() => expect(ban).toHaveBeenCalledWith("survival", "Nachtfalter", "", null, { name: "falter_n", server: "Mossfox & Friends" }));
  await waitFor(() => pane("Banned").getByText(/waiting for Discord/));
  await waitFor(() => expect(pane("Banned").getAllByText(/also in Discord/)).toHaveLength(2), { timeout: 3000 });
  // The tick does not stay for the next one.
  const next = await ask("lena_baut");
  fireEvent.click(next.getByRole("button", { name: "Ban" }));
  await waitFor(() => expect(ban).toHaveBeenLastCalledWith("survival", "lena_baut", "", null, null));
});

test("the bot loses its right while the question is open: the ban in the game counts, and the other one says that it failed", async () => {
  await open();
  const question = await ask("Nachtfalter");
  fireEvent.click(question.getByRole("checkbox", { name: /falter_n/ }));
  act(() => dev!.triggers.discordBansOff.run());
  fireEvent.click(question.getByRole("button", { name: "Ban" }));
  await waitFor(() => pane("Banned").getByText(/failed in Discord/));
});

test("a failed one says so, and lifting it promises nothing about Discord", async () => {
  await open();
  act(() => dev!.triggers.discordBanFails.run(dev!.servers()[0]));
  pane("Banned").getByText(/failed in Discord/);
  fireEvent.click(pane("Banned").getByRole("button", { name: "Unban" }));
  await waitFor(() => expect(getToasts().at(-1)!.message).toBe("xX_griefer_Xx is no longer banned"));
});

test("lifting a ban says that the bot lifts the other one too", async () => {
  await open();
  fireEvent.click(pane("Banned").getByRole("button", { name: "Unban" }));
  await waitFor(() => expect(getToasts().at(-1)!.message).toMatch(/lifts the ban in Discord as soon as it can/));
});
