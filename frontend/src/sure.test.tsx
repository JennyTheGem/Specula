import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { attempt } from "./actions";
import { api, ConfirmError, dev } from "./api";
import { own } from "./api/testOwn";
import App from "./App";
import i18n from "./i18n";
import { passwordNeeded, setSession, startSession, useStore } from "./store";
import { askBan, askPassword, useBan, useSure } from "./sure";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  // Signed in long ago.
  localStorage.setItem("specula-sample-session", "admin");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(path: string) {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return router;
}
/** Right now, as after a sign in. */
const confirmNow = () => act(async () => void (await own(api).confirmPassword("long enough"), setSession(await api.session())));
const press = (name: string | RegExp, inside: Pick<typeof screen, "getByRole"> = screen) => fireEvent.click(inside.getByRole("button", { name }));
const server = (id: string) => useStore.getState().servers.find((s) => s.id === id);

async function question(name: string) {
  // By selector: looking through all of the settings for it takes seconds each time. One without the field may still be closing.
  const card = await vi.waitFor(() => {
    const found = document.querySelector("[role=alertdialog] input[type=password]")?.closest<HTMLElement>("[role=alertdialog]");
    if (!found) throw new Error("No question");
    return found;
  }, 5000);
  const dialog = within(card);
  const field = dialog.getByLabelText<HTMLInputElement>("Your password");
  expect(dialog.getByText(name).closest("[id]")!.id).toBe(card.getAttribute("aria-labelledby"));
  const type = (value: string) => fireEvent.change(field, { target: { value } });
  return { ...dialog, field, type };
}
const closed = () => vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull(), 5000);

test("the question before a removal has the password in it, and says at the field when it is wrong", async () => {
  open("/servers/creative/settings");
  const button = await screen.findByRole("button", { name: "Remove server" });
  button.focus();
  press("Remove server");
  const ask = await question("Remove Creative?");
  expect(document.activeElement).toBe(ask.field);
  expect(ask.field.autocomplete).toBe("current-password");
  expect(document.querySelector<HTMLInputElement>("[autocomplete=username]")?.value).toBe("admin");
  press("Remove server", ask);
  ask.getByText("Enter your password");
  ask.type("wrong");
  press("Remove server", ask);
  await ask.findByText("This password is wrong");
  expect([ask.field.value, document.activeElement]).toEqual(["", ask.field]);
  press("Cancel", ask);
  await closed();
  await vi.waitFor(() => expect(document.activeElement).toBe(button));
  expect(server("creative")).toBeDefined();

  press("Remove server");
  const again = await question("Remove Creative?");
  again.type("long enough");
  press("Remove server", again);
  await screen.findByText("Creative is removed");
  expect(server("creative")).toBeUndefined();
  expect(passwordNeeded()).toBe(false);
});

test("typed a moment ago, the same question comes without the password", async () => {
  open("/servers/survival");
  await screen.findByRole("heading", { name: "Backups" });
  await confirmNow();
  const count = server("survival")!.backups.length;
  fireEvent.click(screen.getAllByRole("button", { name: /^Delete the backup/ })[0]);
  const dialog = within(await screen.findByRole("alertdialog", { name: "Delete this backup?" }));
  expect(dialog.queryByLabelText("Your password")).toBeNull();
  // The time runs out while the question is open.
  dev!.expirePassword();
  press("Delete", dialog);
  const ask = await question("Delete this backup?");
  expect(server("survival")!.backups).toHaveLength(count);
  ask.type("long enough");
  press("Delete", ask);
  await vi.waitFor(() => expect(server("survival")!.backups).toHaveLength(count - 1));
});

test("a download asks, then loads the file", async () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  open("/servers/survival");
  await screen.findByRole("heading", { name: "Backups" });
  const get = () => fireEvent.click(screen.getAllByRole("button", { name: /^Download the backup/ })[0]);
  get();
  press("Cancel", await question("Download this backup?"));
  await closed();
  expect(click).not.toHaveBeenCalled();
  expect(screen.queryByText("The download did not start. Try again.")).toBeNull();
  get();
  const ask = await question("Download this backup?");
  ask.type("long enough");
  press("Download", ask);
  await vi.waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect((click.mock.contexts[0] as HTMLAnchorElement).download).toMatch(/^survival-/);
});

test("another time for a planned backup asks in its own words", async () => {
  open("/servers/survival/settings/schedule");
  const [on] = await screen.findAllByRole("switch");
  fireEvent.click(on);
  press("Save");
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull(), 10_000);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  fireEvent.click(screen.getAllByRole("switch")[0]);
  press("Save");
  const ask = await question("Change when backups run?");
  ask.type("long enough");
  press("Save", ask);
  await vi.waitFor(async () => expect((await api.settings("survival")).schedule.jobs[0].on).toBe(true), 10_000);
});

test("keeping fewer backups asks, a cancel keeps the draft, and raising it does not ask", async () => {
  open("/servers/survival/settings/backups");
  const keep = await screen.findByLabelText<HTMLInputElement>("Keep the newest backups");
  const type = (value: string) => {
    fireEvent.change(keep, { target: { value } });
    fireEvent.blur(keep);
  };
  const saved = async () => (await api.settings("survival")).backups.keep;
  const gone = () => vi.waitFor(() => expect(screen.queryByText("Save", { selector: "button *, button" })).toBeNull(), 10_000);
  type("4");
  const button = screen.getByRole("button", { name: "Save" });
  button.focus();
  press("Save");
  press("Cancel", await question("Keep fewer backups?"));
  await closed();
  await vi.waitFor(() => expect(document.activeElement).toBe(button));
  expect([keep.value, await saved()]).toEqual(["4", 10]);
  press("Save");
  const ask = await question("Keep fewer backups?");
  ask.type("long enough");
  press("Save", ask);
  await gone();
  expect(await saved()).toBe(4);

  act(() => setSession(dev!.expirePassword()));
  type("12");
  press("Save");
  await gone();
  expect(await saved()).toBe(12);
});

test("another version and fewer backups in one save are one question, with the password in it", async () => {
  open("/servers/creative/settings");
  fireEvent.click(await screen.findByRole("combobox", { name: "Type" }, { timeout: 5000 }));
  fireEvent.click(screen.getByRole("option", { name: "Quilt" }));
  const keep = screen.getByLabelText<HTMLInputElement>("Keep the newest backups");
  fireEvent.change(keep, { target: { value: "4" } });
  fireEvent.blur(keep);
  const save = vi.spyOn(api, "saveSettings");
  press("Save");
  const ask = await question("Change to Quilt 26.4.1?");
  for (const text of [/may not go back to Fabric 26.4.1/, /"Back up now" on the General tab/, /deletes the oldest ones/]) ask.getByText(text);
  expect(ask.queryByText(/Each planned backup/)).toBeNull();
  ask.type("long enough");
  press("Save", ask);
  await closed();
  await vi.waitFor(() => expect(server("creative")!.type).toBe("Quilt"), 5000);
  expect([save.mock.calls.length, (await api.settings("creative")).backups.keep]).toEqual([1, 4]);
  expect(document.querySelector("[role=alertdialog]")).toBeNull();
});

test("making someone an admin asks, and a cancel leaves the form as it was", async () => {
  open("/accounts");
  fireEvent.click(await screen.findByRole("button", { name: "Edit mira" }));
  const form = within(await screen.findByRole("dialog"));
  const admin = form.getByRole("switch", { name: /Admin/ });
  fireEvent.click(admin);
  press("Save", form);
  press("Cancel", await question("Make mira an admin for all servers?"));
  await closed();
  expect(admin.getAttribute("aria-checked")).toBe("true");
  expect((await api.accounts()).find((a) => a.name === "mira")?.admin).toBe(false);
  press("Save", form);
  const ask = await question("Make mira an admin for all servers?");
  ask.type("long enough");
  press("Save", ask);
  await screen.findByText("mira's account was changed");
  expect((await api.accounts()).find((a) => a.name === "mira")?.admin).toBe(true);
});

test("signing out answers an open question with no", async () => {
  open("/servers/creative/settings");
  await screen.findByRole("button", { name: "Remove server" });
  press("Remove server");
  await question("Remove Creative?");
  act(() => setSession({ status: "signedOut" }));
  await screen.findByRole("heading", { name: "Sign in" });
  act(() => setSession(dev!.session()));
  await screen.findByRole("heading", { name: "Servers" });
  await closed();
  expect(server("creative")).toBeDefined();
});

test("a newer question starts with an empty field", async () => {
  open("/servers");
  await screen.findByRole("heading", { name: "Servers" });
  act(() => void askPassword({ title: "First?" }));
  (await question("First?")).type("long enough");
  act(() => void askPassword({ title: "Second?" }));
  const { field } = await question("Second?");
  expect([field.value, document.activeElement]).toEqual(["", field]);
});

test("nobody gets the question of the one who was signed in before", async () => {
  open("/servers");
  await screen.findByRole("heading", { name: "Servers" });
  let asked!: Promise<boolean>;
  act(() => void (asked = askPassword({ title: "Remove Creative?" })));
  await question("Remove Creative?");
  act(() => startSession(dev!.lookAs("moderator")));
  expect(useSure.getState().open).toBe(false);
  expect(await asked).toBe(false);

  let refuse!: (error: Error) => void;
  const late = attempt(() => new Promise((_, reject) => (refuse = reject)));
  act(() => startSession(dev!.lookAs("admin")));
  await act(async () => refuse(new ConfirmError()));
  expect(useSure.getState().open).toBe(false);
  expect(await late).toBe(false);
});

test("going to another page answers an open question with no", async () => {
  const router = open("/servers");
  await screen.findByRole("heading", { name: "Servers" });
  let asked!: Promise<boolean>;
  act(() => void (asked = askPassword({ title: "Remove Creative?" })));
  await question("Remove Creative?");
  await act(() => router.navigate("/settings"));
  await closed();
  expect(await asked).toBe(false);
});

test("the back button also answers a plain question with no", async () => {
  const router = open("/servers");
  await act(() => router.navigate("/servers/creative/settings"));
  await screen.findByRole("button", { name: "Remove server" });
  await confirmNow();
  press("Remove server");
  await screen.findByRole("alertdialog", { name: "Remove Creative?" });
  await act(() => router.navigate(-1));
  await closed();
  expect(server("creative")).toBeDefined();
});

test("an answer closes the question before the caller goes on, so the focus is back before a row leaves", async () => {
  const order: string[] = [];
  const answered = askBan({ name: "Mossfox" }).then(() => order.push("goes on"));
  // As React does: it renders in a microtask queued when the store changes.
  const stop = useBan.subscribe(() => queueMicrotask(() => order.push("renders")));
  useBan.getState().asked!.answer({ reason: "", lasts: null, inDiscord: null });
  await answered;
  stop();
  expect(order).toEqual(["renders", "goes on"]);
});
