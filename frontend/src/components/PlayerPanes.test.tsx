import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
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

test("a ban from a list asks for a reason: Escape bans nobody, Enter bans, the focus goes to the pane's title", async () => {
  open("admin");
  const online = await pane("Playing now");
  const banned = () => useStore.getState().servers[0].banned.some((b) => b.player === "Kupferkessel");
  const ask = async () => {
    const button = online.getByRole("button", { name: "Ban Kupferkessel" });
    button.focus();
    fireEvent.click(button);
    const dialog = within(await screen.findByRole("alertdialog", { name: "Ban Kupferkessel?" }));
    const field = dialog.getByLabelText<HTMLInputElement>("Reason, shown to the player (optional)");
    await waitFor(() => expect(document.activeElement).toBe(field));
    return { ...dialog, field, button };
  };

  const first = await ask();
  first.getByText("Kupferkessel is disconnected and cannot join until you unban them.");
  expect(first.getByRole("button", { name: "Ban" }).className).toContain("beyBtn--danger");
  expect(first.field.maxLength).toBe(200);
  fireEvent.change(first.field, { target: { value: "Never mind" } });
  await act(async () => void fireEvent.keyDown(first.field, { key: "Escape" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(banned()).toBe(false);
  expect(document.activeElement).toBe(first.button);

  const second = await ask();
  expect(second.field.value).toBe("");
  // A held Enter does not send the form.
  expect(fireEvent.keyDown(second.field, { key: "Enter", repeat: true })).toBe(false);
  fireEvent.change(second.field, { target: { value: "  Took my boat " } });
  await act(async () => void fireEvent.submit(second.field.closest("form")!));
  await waitFor(() => expect(banned()).toBe(true));
  expect((await api.player("survival", "Kupferkessel"))!.marks![0]).toMatchObject({ action: "ban", reason: "Took my boat" });
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Playing now"));
});

test("a ban can have an end: the question says so and the list shows what is left", async () => {
  open("admin");
  const online = await pane("Playing now");
  const ask = async (name: string) => {
    fireEvent.click(online.getByRole("button", { name: `Ban ${name}` }));
    return within(await screen.findByRole("alertdialog", { name: `Ban ${name}?` }));
  };

  const dialog = await ask("Kupferkessel");
  expect(dialog.getByRole("radio", { name: "Forever" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(dialog.getByRole("radio", { name: "7 days" }));
  dialog.getByText("Kupferkessel is disconnected and cannot join for 7 days, unless you unban them sooner.");
  await act(async () => void fireEvent.click(dialog.getByRole("button", { name: "Ban" })));

  const list = await pane("Banned");
  await list.findByText("7 days left");
  // The next question starts at forever again.
  expect((await ask("Mossfox")).getByRole("radio", { name: "Forever" }).getAttribute("aria-checked")).toBe("true");
});
