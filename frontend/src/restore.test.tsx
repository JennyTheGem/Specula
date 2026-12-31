import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev, type Server } from "./api";
import App from "./App";
import { toast } from "./components/beyond/primitives/toast";
import { getToasts } from "./components/beyond/primitives/toast/toastQueue";
import i18n from "./i18n";
import { applyEvent, useStore } from "./store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], real: [], waiting: [], running: {}, turns: new Map(), loaded: false, lost: false });
});
afterEach(() => {
  cleanup();
  dev!.setAnswers({ fail: false, slow: false });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (page: string, typedAt = Date.now()) => {
  localStorage.setItem("specula-sample-session", JSON.stringify({ name: "admin", admin: true, typedAt }));
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [page] })} useTransitions={false} />);
};
const real = (id = "creative") => useStore.getState().real.find((s) => s.id === id)!;
const tell = (patch: Partial<Server>, id = "creative") => act(() => applyEvent({ type: "server", server: { ...real(id), ...patch } }));
const buttons = () => screen.findAllByRole("button", { name: /^Restore the backup from/ });
const isOff = (element: Element) => element.getAttribute("aria-disabled") === "true";
const isBusy = (element: Element) => element.getAttribute("aria-busy") === "true";
const reason = (element: Element) => document.getElementById(element.getAttribute("aria-describedby") ?? "")?.textContent;
const said = () => getToasts().map(({ message }) => message);

test("it asks with the time, what goes and stays, and both versions only when they differ", async () => {
  open("/servers/creative");
  const [newest, old] = await buttons();
  const send = vi.spyOn(api, "restoreBackup").mockResolvedValue();
  fireEvent.click(newest);
  let question = await screen.findByRole("alertdialog", { name: "Restore this backup?" });
  expect(question.textContent).not.toContain("1.21.11");
  fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(old);
  question = await screen.findByRole("alertdialog");
  const time = old.getAttribute("aria-label")!.replace("Restore the backup from ", "");
  for (const part of [time, "is gone from the server", "bans, operators", "Permissions that mods keep", "Fabric 1.21.11", "Fabric 26.4.1", "is kept until"]) expect(question.textContent).toContain(part);
  fireEvent.click(within(question).getByRole("button", { name: "Restore" }));
  await waitFor(() => expect(send).toHaveBeenCalledWith("creative", real().backups[1].id));
});

test("a backup of a newer world says that the server needs that version first", async () => {
  open("/servers/creative");
  const [newest] = await buttons();
  tell({ version: "1.21.11" });
  fireEvent.click(newest);
  expect((await screen.findByRole("alertdialog", { name: "Restore this backup?" })).textContent).toContain("Back then it ran Fabric 26.4.1, which is newer than Fabric 1.21.11. It only starts again once you pick 26.4.1 or newer in its settings.");
});

test("a backup that nobody knows the version of says what the next start can do", async () => {
  open("/servers/creative");
  const [newest] = await buttons();
  const [first, ...others] = real().backups;
  tell({ backups: [{ ...first, ran: null }, ...others] });
  fireEvent.click(newest);
  expect((await screen.findByRole("alertdialog", { name: "Restore this backup?" })).textContent).toContain("Nobody knows which version it ran back then. If that was newer than Fabric 26.4.1, the next start can break this world.");
});

test("it says that the mods go back too, and nothing of them for Vanilla", async () => {
  open("/servers/creative");
  const ask = async () => {
    fireEvent.click((await buttons())[0]);
    const { textContent } = await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    return textContent;
  };
  expect(await ask()).toContain("Mods go back to the ones from then, too.");
  tell({ type: "Paper" as Server["type"] });
  expect(await ask()).toContain("Plugins go back to the ones from then, too.");
  tell({ type: "Vanilla", mods: null });
  expect(await ask()).not.toMatch(/(Mods|Plugins) go back/);
});

test("after 10 minutes the same question takes the password", async () => {
  open("/servers/creative", Date.now() - 11 * 60_000);
  const [newest] = await buttons();
  fireEvent.click(newest);
  const question = await screen.findByRole("alertdialog", { name: "Restore this backup?" });
  fireEvent.change(within(question).getByLabelText(/password/i, { selector: "input" }), { target: { value: "long enough" } });
  fireEvent.click(within(question).getByRole("button", { name: "Restore" }));
  await waitFor(() => expect(real().restoring).not.toBeNull());
});

test("while the server runs every button is off and the page says why, also in the menu", async () => {
  open("/servers/survival");
  const [first] = await buttons();
  expect(isOff(first)).toBe(true);
  expect(first.querySelector("[stroke-dasharray]")).not.toBeNull();
  expect(reason(first)).toBe("To restore a backup, stop Survival first.");
  fireEvent.click(first);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  fireEvent.contextMenu(first);
  const entry = await screen.findByRole("menuitem", { name: /^Restore/ });
  expect([isOff(entry), entry.textContent]).toEqual([true, "RestoreTo restore a backup, stop Survival first."]);
  tell({ backingUp: true }, "survival");
  expect(reason(first)).toBe("Backing up");
});

test("while it runs: only its row spins, everything that would fight with it is off, then everyone hears how it ended", async () => {
  open("/servers/creative");
  const [newest, old] = await buttons();
  const power = screen.getByRole("switch", { name: "Run Creative" });
  const { id, at } = real().backups[0];
  // Someone else pressed it.
  tell({ restoring: { id, at } });
  const deletes = screen.getAllByRole("button", { name: /^Delete the backup from/ });
  expect([isBusy(newest), isBusy(old), isOff(old), isBusy(power), ...deletes.map(isOff), isOff(screen.getByRole("button", { name: "Back up now" }))]).toEqual([true, false, true, true, true, true, true]);
  expect(reason(old)).toMatch(/^Restoring the backup from /);
  expect(document.getElementById(old.getAttribute("aria-describedby")!)!.getAttribute("role")).toBe("status");
  tell({ restoring: null, restored: { of: at, worked: true } });
  expect(said()).toEqual([expect.stringMatching(/^Creative: The backup from .* is restored$/)]);
  expect(isOff(old)).toBe(false);
  screen.getByText(/The replaced world is kept until/);

  tell({ restoring: { id, at } });
  expect(screen.queryByText(/The replaced world is kept until/)).toBeNull();
  tell({ restoring: null, restored: { of: at, worked: false } });
  expect(said()).toHaveLength(1);
  expect(said()[0]).toMatch(/was not restored. The world is as it was.$/);
  screen.getByText(/^The backup from .* was not restored/);
});

test("the end is told on another page too, and not to someone who only finds it there", async () => {
  open("/");
  await screen.findByRole("button", { name: "Remove Creative" });
  const [{ id, at }] = real().backups;
  tell({ restored: { of: at, worked: true } });
  expect(said()).toEqual([]);
  tell({ restoring: { id, at } });
  screen.getByRole("button", { name: "Creative cannot be removed while a backup is restored" });
  screen.getByText(/restoring a\sbackup$/);
  tell({ restoring: null, restored: { of: at, worked: true } });
  expect(said()).toHaveLength(1);
});

test("a refused one says that nothing changed, a lost answer of one that runs says nothing", async () => {
  open("/servers/creative");
  const [newest] = await buttons();
  const confirm = async () => {
    fireEvent.click(newest);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Restore" }));
  };
  dev!.setAnswers({ fail: true });
  await confirm();
  await waitFor(() => expect(said()).toEqual([expect.stringMatching(/was not restored. The world is as it was.$/)]));
  expect([isBusy(newest), real().restoring]).toEqual([false, null]);
  dev!.setAnswers({ fail: false });
  toast.clear();
  const { id, at } = real().backups[0];
  vi.spyOn(api, "restoreBackup").mockImplementation(async () => {
    applyEvent({ type: "server", server: { ...real(), restoring: { id, at } } });
    throw new Error("no answer");
  });
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await confirm();
  await waitFor(() => expect(isBusy(newest)).toBe(true));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(said()).toEqual([]);
});

test("an answer that gets lost only after the end does not say that it failed", async () => {
  open("/servers/creative");
  const [newest] = await buttons();
  const { id, at } = real().backups[0];
  let lose = () => {};
  vi.spyOn(api, "restoreBackup").mockImplementation(() => new Promise((_, reject) => (lose = () => reject(new Error("no answer")))));
  fireEvent.click(newest);
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Restore" }));
  await waitFor(() => expect(api.restoreBackup).toHaveBeenCalled());
  tell({ restoring: { id, at } });
  tell({ restoring: null, restored: { of: at, worked: true } });
  await act(async () => lose());
  await waitFor(() => expect(isBusy(newest)).toBe(false));
  expect(said()).toEqual([expect.stringMatching(/ is restored$/)]);
});
