import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "./App";
import { showDev } from "./dev/open";
import i18n from "./i18n";
import { applyEvent, passwordNeeded, setSession, useStore } from "./store";

const state = (id: string) => useStore.getState().servers.find((s) => s.id === id)?.state;

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  useStore.setState({ session: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("stopping a server with players asks first, cancel leaves it running", async () => {
  render(<MemoryRouter initialEntries={["/servers/survival"]}><App /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("switch", { name: "Run Survival" }));
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(state("survival")).toBe("online");

  fireEvent.click(screen.getByRole("switch", { name: "Run Survival" }));
  fireEvent.click(await screen.findByRole("radio", { name: "Right away" }));
  fireEvent.click(screen.getByRole("button", { name: "Stop now" }));
  await vi.waitFor(() => expect(state("survival")).toBe("stopping"));
});

test("the nav folds from six servers on and keeps the open one in sight", async () => {
  render(<MemoryRouter initialEntries={["/servers/s6"]}><App /></MemoryRouter>);
  await screen.findByRole("link", { name: "Modded" });
  const [first] = useStore.getState().servers;
  const add = (n: number) => act(() => applyEvent({ type: "server", server: { ...first, id: `s${n}`, name: `Extra ${n}` } }));
  add(4);
  add(5);
  expect(screen.queryByRole("button", { name: /more/ })).toBeNull();
  add(6);
  add(7);
  expect(screen.queryByRole("link", { name: "Extra 6" })).not.toBeNull();
  expect(screen.queryByRole("link", { name: "Extra 7" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "2 more" }));
  expect(screen.queryByRole("link", { name: "Extra 7" })).not.toBeNull();
});

test("focus stays on the board when the pressed row, or its whole pane, goes away", async () => {
  render(<MemoryRouter initialEntries={["/servers/survival"]}><App /></MemoryRouter>);
  const press = async (name: string) => {
    const button = await screen.findByRole("button", { name });
    button.focus();
    fireEvent.click(button);
  };
  await press("Remove PixelPaula");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Whitelist"));
  await press("Accept Haselmaus");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Wants to join"));
  await press("Decline redstone_rike");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Decline redstone_rike" })).toBeNull());
  await press("Decline Moosbart");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Whitelist"));
  await press("Close the report about TinkerTom");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Close the report about TinkerTom" })).toBeNull());
  await press("Close the report about oxid4te");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Backups"));
});

test("a server removed while its page is open leaves focus and title in place", async () => {
  render(<MemoryRouter initialEntries={["/servers/creative"]}><App /></MemoryRouter>);
  (await screen.findByRole("switch", { name: "Run Creative" })).focus();
  act(() => applyEvent({ type: "removed", serverId: "creative" }));
  await screen.findByRole("heading", { name: "This server does not exist" });
  expect(document.activeElement?.tagName).toBe("MAIN");
  await vi.waitFor(() => expect(document.title).toBe("This server does not exist - Specula"));
});

test("a server can have the id constructor", async () => {
  render(<MemoryRouter initialEntries={["/servers/constructor"]}><App /></MemoryRouter>);
  await screen.findByRole("link", { name: "Modded" });
  const [first] = useStore.getState().servers;
  act(() => applyEvent({ type: "server", server: { ...first, id: "constructor", name: "Constructor" } }));
  expect(screen.queryByRole("switch", { name: "Run Constructor" })).not.toBeNull();
  const line = { level: "info", message: "hello", time: "12:00:00", source: "main" } as const;
  act(() => applyEvent({ type: "log", serverId: "constructor", lines: [line] }));
  expect(useStore.getState().logs.constructor).toEqual([line]);
});

test("a helper sees requests, but no power switch, console or whitelist", async () => {
  localStorage.setItem("specula-sample-session", "jonas");
  render(<MemoryRouter initialEntries={["/servers/survival/console"]}><App /></MemoryRouter>);
  await screen.findByRole("heading", { name: "Survival" });
  screen.getByRole("heading", { name: "Wants to join" });
  // With the number of requests, or without one after the test before.
  screen.getByRole("link", { name: /^Players/ });
  expect(screen.queryByRole("switch")).toBeNull();
  for (const name of ["Console", "Accounts", "Creative"]) expect(screen.queryByRole("link", { name })).toBeNull();
  for (const name of ["Console", "Whitelist", "Backups"]) expect(screen.queryByRole("heading", { name })).toBeNull();
  expect(screen.queryByRole("button", { name: /^(Kick|Ban|Restart)/ })).toBeNull();
  // No menu the keyboard cannot reach.
  const [survival] = useStore.getState().servers;
  act(() => applyEvent({ type: "server", server: { ...survival, state: "online", online: [{ name: "Mossfox", joinedAt: 0 }] } }));
  expect(screen.getByText("Mossfox").closest("[data-bey-context]")).toBeNull();
});

test("what a running server uses moves only its own meters, which keep their place and say so before it was measured", async () => {
  render(<MemoryRouter initialEntries={["/servers/survival"]}><App /></MemoryRouter>);
  await screen.findByRole("heading", { name: "Survival" });
  const [survival] = useStore.getState().servers;
  act(() => applyEvent({ type: "server", server: { ...survival, state: "online", memory: { used: 0, limit: 4, saved: 4 }, cpu: 0 } }));
  const meters = screen.getAllByRole("meter");
  expect(meters.map((meter) => meter.getAttribute("aria-valuetext"))).toEqual(["Not measured", "Not measured"]);
  const others = useStore.getState().servers.slice(1);
  act(() => applyEvent({ type: "usage", serverId: "survival", memory: 4.1, cpu: 0 }));
  expect(screen.getAllByRole("meter").map((meter) => [meter.getAttribute("aria-valuenow"), meter.getAttribute("aria-valuetext")])).toEqual([["4", expect.stringContaining("4.1")], ["0", expect.stringContaining("0%")]]);
  expect(screen.getAllByRole("meter")).toEqual(meters);
  expect(useStore.getState().servers.slice(1)).toEqual(others);
});

test("another account gets its own live data", async () => {
  render(<MemoryRouter initialEntries={["/servers"]}><App /></MemoryRouter>);
  await screen.findByRole("link", { name: "Modded" });
  localStorage.setItem("specula-sample-session", "jonas");
  act(() => setSession({ status: "signedIn", confirmedFor: 0, account: { id: "a3", name: "jonas", admin: false, servers: { survival: "helper" }, ownPassword: true } }));
  expect(useStore.getState().servers.map((s) => s.id)).toEqual(["survival"]);
});

test("a session that ended elsewhere leads to the sign in page", async () => {
  localStorage.setItem("specula-sample-session", "");
  setSession({ status: "signedIn", confirmedFor: 0, account: { id: "a1", name: "admin", admin: true, servers: {}, ownPassword: true } });
  render(<MemoryRouter initialEntries={["/servers"]}><App /></MemoryRouter>);
  await screen.findByLabelText("Password");
  screen.getByText(/^Your session was ended/, { selector: "p" });
});

test("the dev tools switch the role, open pages the nav has not and stay there on the whitelist page", async () => {
  render(<MemoryRouter initialEntries={["/servers/survival"]} useTransitions={false}><App /></MemoryRouter>);
  await screen.findByRole("switch", { name: "Run Survival" });
  fireEvent.click(screen.getByRole("button", { name: "Dev tools" }));
  const panel = within(await screen.findByRole("complementary", { name: "Dev tools" }));
  const press = (name: string) => fireEvent.click(panel.getByRole("button", { name }));
  const tab = (name: string) => fireEvent.click(panel.getByRole("tab", { name }));
  press("Helper");
  await screen.findByRole("heading", { name: "Survival" });
  expect(screen.queryByRole("switch", { name: "Run Survival" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Accounts" })).toBeNull();

  press("Signed out");
  await screen.findByLabelText("Password");
  // A page behind the sign in, from the sign in page.
  tab("Pages");
  fireEvent.click(within(panel.getByRole("group", { name: "Not found" })).getByRole("button", { name: "Player" }));
  await screen.findByRole("heading", { name: "Nobody by that name was here" });
  tab("Data");
  const again = panel.getByRole("button", { name: "Ask password again" });
  expect([passwordNeeded(), again.getAttribute("aria-disabled")]).toEqual([false, null]);
  press("Ask password again");
  expect([passwordNeeded(), again.getAttribute("aria-disabled")]).toEqual([true, "true"]);
  press("Reset sample data");
  await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));

  tab("Pages");
  press("Works");
  await screen.findByLabelText("Minecraft name");
  press("Already used");
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("This link was already used"));
  fireEvent.click(panel.getByRole("button", { name: "Close dev tools" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Dev tools" }));
  act(() => showDev(false));
});

test("an admin adds an account, and cannot change their own", async () => {
  render(<MemoryRouter initialEntries={["/accounts"]}><App /></MemoryRouter>);
  await screen.findByText("Moderator on Survival and Creative");
  screen.getByRole("button", { name: "Edit mira" });
  expect(screen.queryByRole("button", { name: /(Edit|Remove) admin/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Add account" }));
  const dialog = within(await screen.findByRole("dialog"));
  const name = dialog.getByLabelText("User name");
  const password = dialog.getByLabelText("Password");
  const save = () => fireEvent.click(dialog.getByRole("button", { name: "Add account" }));
  fireEvent.change(name, { target: { value: "Jonas" } });
  fireEvent.change(password, { target: { value: "long enough" } });
  save();
  await vi.waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
  dialog.getByText("Another account has this name");
  fireEvent.change(name, { target: { value: "nils" } });
  save();
  // Typed long ago.
  const question = within(await screen.findByRole("alertdialog", { name: "Add an account for nils?" }));
  expect(screen.queryByRole("button", { name: "Edit nils" })).toBeNull();
  fireEvent.change(question.getByLabelText("Your password"), { target: { value: "long enough" } });
  fireEvent.click(question.getByRole("button", { name: "Add account" }));
  await screen.findByRole("button", { name: "Edit nils" });
  expect(screen.getByText("8 accounts")).toBeTruthy();
  expect(screen.getByText("No servers yet")).toBeTruthy();
});

test("a sign-up link needs no session, checks the name and ends in a thank you", async () => {
  localStorage.setItem("specula-sample-session", "");
  render(<MemoryRouter initialEntries={["/join/demo"]}><App /></MemoryRouter>);
  const name = await screen.findByLabelText("Minecraft name");
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
  await vi.waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
  fireEvent.change(name, { target: { value: "Wandervogel" } });
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Request sent"));
});

test("the note of a request opens on a click", async () => {
  localStorage.setItem("specula-sample-session", "jonas");
  render(<MemoryRouter initialEntries={["/servers/survival"]}><App /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: /^Mossfox knows me/ }));
  within(await screen.findByRole("dialog", { name: "Note from redstone_rike" })).getByText(/storage room at spawn/);
  // Answered by someone else meanwhile.
  await act(async () => {
    applyEvent({ type: "server", server: { ...useStore.getState().servers[0], requests: [] } });
    await new Promise((done) => setTimeout(done, 100));
  });
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Wants to join" }));
});
