import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";
import { showDev } from "./open";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
});
afterEach(() => {
  cleanup();
  showDev(false);
  vi.unstubAllGlobals();
});

// From the dashboard on purpose: signing out there redirects, which must not win over the page asked for.
test("the dev tools open a public page as a stranger sees it, and the dev button stays", async () => {
  showDev(true);
  render(<MemoryRouter initialEntries={["/servers/survival"]}><App /></MemoryRouter>);
  // Looking by role is slow enough to keep the panel from ever showing up.
  await vi.waitFor(() => expect(document.querySelector(".devPanel")).not.toBeNull(), 10_000);
  fireEvent.click(screen.getByRole("tab", { name: "Pages" }));
  fireEvent.click(screen.getByRole("button", { name: "Private" }));
  await screen.findByRole("heading", { name: "There is no page here" }, { timeout: 5000 });
  screen.getByRole("button", { name: "Dev tools" });
  fireEvent.click(screen.getByRole("button", { name: "Everything on" }));
  await screen.findByRole("link", { name: "Open the full map" }, { timeout: 5000 });
  screen.getByText("Mossfox");
}, 40_000);

test("the server admin of the role switch is nora, who runs Survival and helps on Creative", async () => {
  showDev(true);
  render(<MemoryRouter initialEntries={["/servers"]}><App /></MemoryRouter>);
  const button = await screen.findByRole("button", { name: "Server admin" });
  expect(button.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(button);
  await vi.waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"));
  expect(useStore.getState().session).toMatchObject({ status: "signedIn", account: { name: "nora", admin: false, servers: { survival: "admin", creative: "helper" } } });
});

test("the owner of the role switch is finja, and the main owner stays its own button", async () => {
  showDev(true);
  render(<MemoryRouter initialEntries={["/servers"]}><App /></MemoryRouter>);
  const button = await screen.findByRole("button", { name: "Owner" });
  fireEvent.click(button);
  await vi.waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"));
  expect(screen.getByRole("button", { name: "Main owner" }).getAttribute("aria-pressed")).toBe("false");
  expect(useStore.getState().session).toMatchObject({ status: "signedIn", account: { name: "finja", admin: true, coOwner: true } });
  // The sign in page takes any password for her, and then asks for a code.
  await expect(api.signIn("finja", "anything at all")).resolves.toEqual({ status: "code", expiresIn: 300_000 });
});

test("someone else signs in without a word to this page, and the next form says so", async () => {
  useStore.setState({ session: null, servers: [], loaded: false, ended: false });
  showDev(true);
  render(<MemoryRouter initialEntries={["/account"]}><App /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("tab", { name: "Data" }));
  fireEvent.click(screen.getByRole("button", { name: "Someone else here" }));
  const shown = () => useStore.getState().session;
  expect(shown()).toMatchObject({ account: { name: "admin" } });
  await expect(api.session()).resolves.toMatchObject({ status: "signedIn", account: { name: "owner" } });
  fireEvent.click(await screen.findByRole("button", { name: "Change password" }));
  const form = within(await screen.findByRole("dialog", { name: "Change password" }));
  fireEvent.change(form.getByLabelText("Current password"), { target: { value: "old password" } });
  fireEvent.change(form.getByLabelText("New password"), { target: { value: "long enough" } });
  fireEvent.click(form.getByRole("button", { name: "Change password" }));
  await screen.findByText("Someone else is signed in now. Nothing was changed.", { selector: ".beyToast__message" });
  expect(shown()).toMatchObject({ account: { name: "owner" } });
});

test("the panel opens again on the tab it was closed on", async () => {
  showDev(true);
  render(<MemoryRouter initialEntries={["/settings"]}><App /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("tab", { name: "Data" }));
  fireEvent.click(screen.getByRole("button", { name: "Close dev tools" }));
  expect(document.querySelector(".devPanel")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Dev tools" }));
  expect(screen.getByRole("tab", { name: "Data" }).getAttribute("aria-selected")).toBe("true");
});

test("No public address takes the address of the sample away and gives it back", async () => {
  showDev(true);
  localStorage.setItem("specula-sample-session", JSON.stringify({ name: "owner", admin: true, typedAt: Date.now() }));
  render(<MemoryRouter initialEntries={["/servers"]}><App /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("tab", { name: "Data" }, { timeout: 10_000 }));
  const button = screen.getByRole("button", { name: "No public address" });
  for (const has of [false, true]) {
    fireEvent.click(button);
    expect((await api.discord())!.hasAddress).toBe(has);
  }
});

test("Bot is public makes the bot of the sample public and takes it back", async () => {
  showDev(true);
  localStorage.setItem("specula-sample-session", JSON.stringify({ name: "owner", admin: true, typedAt: Date.now() }));
  render(<MemoryRouter initialEntries={["/servers"]}><App /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("tab", { name: "Data" }, { timeout: 10_000 }));
  const button = screen.getByRole("button", { name: "Bot is public" });
  for (const on of [true, false]) {
    fireEvent.click(button);
    expect((await api.discord())!.isPublic).toBe(on);
  }
});
