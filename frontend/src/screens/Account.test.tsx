import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, ApiError, dev } from "../api";
import { own, typed } from "../api/testOwn";
import App from "../App";
import i18n from "../i18n";
import { accountNow, applyEvent, passwordNeeded, signOut, startSession, useStore } from "../store";
import { askPassword } from "../sure";
import { toast } from "../components/beyond/primitives/toast";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], loaded: false, ended: false });
});
/** Keeps every call of one function waiting until the test lets it through or fails it. */
function hold(name: "sessions" | "endSession" | "endOtherSessions" | "signOut" | "changePassword" | "giveUpOwner") {
  const real = api[name] as (...args: unknown[]) => Promise<unknown>;
  const calls: { pass: () => void; fail: () => void }[] = [];
  const spy = vi.spyOn(api, name).mockImplementation(((...args: unknown[]) => new Promise((resolve, reject) => calls.push({ pass: () => resolve(real(...args)), fail: () => reject(new Error("no")) }))) as never);
  return { spy, pass: (i = 0) => act(async () => calls[i].pass()), fail: (i = 0) => act(async () => calls[i].fail()) };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(as = "admin") {
  localStorage.setItem("specula-sample-session", as);
  render(<MemoryRouter initialEntries={["/account"]} useTransitions={false}><App /></MemoryRouter>);
  const list = await screen.findByRole("list", { name: "Where you are signed in" });
  return { rows: () => within(list).getAllByRole("listitem").map((row) => row.textContent ?? "") };
}
const press = (name: string) => {
  const button = screen.getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
  return button;
};
const heading = () => screen.getByRole("heading", { name: "Where you are signed in" });

test("a helper sees name, role and sessions, and cannot sign out where nobody is", async () => {
  const { rows } = await open("jonas");
  await screen.findByText("Helper on Survival");
  screen.getByText("jonas");
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toContain("This device");
  const others = press("Sign out everywhere else");
  expect(others.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(others);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("a session ends without a question, and focus stays in the list", async () => {
  const { rows } = await open();
  expect(rows()).toHaveLength(4);
  press("Sign out Safari on iPhone");
  await screen.findByText("Safari on iPhone is signed out");
  await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
  expect(rows()).toHaveLength(3);
});

test("the menu of a row ends it too, with the same way back for the focus", async () => {
  const { rows } = await open();
  fireEvent.contextMenu(screen.getByText("Firefox on Linux"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
  await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
});

test("a row that was ended elsewhere takes the focus to the title too, a new sign in leaves it alone", async () => {
  const { rows } = await open();
  screen.getByRole("button", { name: "Sign out Firefox on Linux" }).focus();
  act(() => dev!.addSession());
  await screen.findByText("Chrome on Android");
  expect(rows()[1]).toContain("Chrome on Android");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Sign out Firefox on Linux");
  await act(() => api.endOtherSessions());
  await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
});

test("everywhere else asks once", async () => {
  const { rows } = await open();
  press("Sign out everywhere else");
  const ask = within(await screen.findByRole("alertdialog", { name: "Sign out everywhere else?" }));
  ask.getByText(/^3 other devices/);
  fireEvent.click(ask.getByRole("button", { name: "Sign out" }));
  await screen.findByText("You are signed out everywhere else");
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
});

test("the password changes in one form, a wrong one is said at its field", async () => {
  const { rows } = await open();
  press("Change password");
  const form = within(await screen.findByRole("dialog", { name: "Change password" }));
  const current = form.getByLabelText<HTMLInputElement>("Current password");
  const next = form.getByLabelText<HTMLInputElement>("New password");
  expect([current.autocomplete, next.autocomplete]).toEqual(["current-password", "new-password"]);
  expect(document.querySelector<HTMLInputElement>("[autocomplete=username]")?.value).toBe("admin");
  const save = () => fireEvent.click(form.getByRole("button", { name: "Change password" }));
  save();
  form.getByText("Enter your password");
  expect(document.activeElement).toBe(current);
  fireEvent.change(current, { target: { value: "wrong" } });
  save();
  form.getByText("Use 10 to 200 characters, at least 8 besides the user name");
  expect(document.activeElement).toBe(next);
  fireEvent.change(next, { target: { value: "long enough" } });
  save();
  await form.findByText("This password is wrong");
  expect([document.activeElement, current.value, next.value]).toEqual([current, "", "long enough"]);
  expect(rows()).toHaveLength(4);
  fireEvent.change(current, { target: { value: "old password" } });
  save();
  await screen.findByText("Your password is changed. You are signed out everywhere else.");
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(passwordNeeded()).toBe(false);
});

test("a session that was ended elsewhere leads to the sign in page, which says so until the next one", async () => {
  await open();
  act(() => dev!.endSession());
  await screen.findByText("Your session was ended. Sign in again to continue.", { selector: "p" });
  expect(screen.queryByRole("alert")?.textContent).toBeFalsy();
  fireEvent.change(screen.getByLabelText("User name"), { target: { value: "admin" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long enough" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
  await screen.findByLabelText("Password");
  expect(screen.queryByText(/session was ended/, { selector: "p" })).toBeNull();
});

test("a session that ends under an open question leaves the focus in the first field", async () => {
  await open();
  press("Sign out everywhere else");
  await screen.findByRole("alertdialog");
  act(() => dev!.endSession());
  // A browser gives the focus of the question to the first button that is left, jsdom does not.
  screen.getAllByRole("button")[0].focus();
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("User name")));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("the line goes for good once a sign in failed", async () => {
  await open();
  act(() => dev!.endSession());
  await screen.findByText(/session was ended/, { selector: "p" });
  const enter = (password: string) => {
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: password } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  };
  fireEvent.change(screen.getByLabelText("User name"), { target: { value: "admin" } });
  enter("wrong");
  await screen.findByText(i18n.t("login.wrong"), { selector: "[role=alert] *, [role=alert]" });
  enter("long enough");
  expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("aria-busy")).toBe("true");
  expect(screen.queryByText(/session was ended/, { selector: "p" })).toBeNull();
  // Else it signs in during the next test.
  await vi.waitFor(() => expect(useStore.getState().session?.status).toBe("signedIn"));
});

test("signing out is not told as an ended session, even when its last event comes late", async () => {
  await open();
  await act(signOut);
  act(() => applyEvent({ type: "ended" }));
  expect(useStore.getState().ended).toBe(false);
});

test("a password change that comes through after its session does not count as typed for the next one", async () => {
  await open();
  let done = (_left: number) => {};
  vi.spyOn(api, "changePassword").mockReturnValue(new Promise((resolve) => (done = resolve)));
  press("Change password");
  const form = within(await screen.findByRole("dialog", { name: "Change password" }));
  fireEvent.change(form.getByLabelText("Current password"), { target: { value: "old password" } });
  fireEvent.change(form.getByLabelText("New password"), { target: { value: "long enough" } });
  fireEvent.click(form.getByRole("button", { name: "Change password" }));
  await vi.waitFor(() => expect(api.changePassword).toHaveBeenCalled());
  act(() => startSession({ status: "signedIn", confirmedFor: 0, account: { id: "a3", name: "jonas", admin: false, servers: {}, ownPassword: true } }));
  await act(async () => done(60_000));
  expect(passwordNeeded()).toBe(true);
  expect(screen.queryByText(/Your password is changed/)).toBeNull();
});

test("nobody else's password is changed when news about the account comes while the form asks who is signed in", async () => {
  await open();
  const waits: (() => void)[] = [];
  const jonas = { status: "signedIn", confirmedFor: 0, account: { id: "a3", name: "jonas", admin: false, servers: {}, ownPassword: true } } as const;
  vi.spyOn(api, "session").mockImplementation(() => new Promise((resolve) => void waits.push(() => resolve(jonas))));
  const change = vi.spyOn(api, "changePassword");
  press("Change password");
  const form = within(await screen.findByRole("dialog", { name: "Change password" }));
  fireEvent.change(form.getByLabelText("Current password"), { target: { value: "old password" } });
  fireEvent.change(form.getByLabelText("New password"), { target: { value: "long enough" } });
  fireEvent.click(form.getByRole("button", { name: "Change password" }));
  act(() => applyEvent({ type: "owner", id: "a1" }));
  await act(async () => waits[0]());
  expect(change).not.toHaveBeenCalled();
  await act(async () => waits[1]());
  expect(change).not.toHaveBeenCalled();
  expect(accountNow()?.name).toBe("jonas");
});

test("a wrong password shows who is signed in now, also when news about the account comes while the form asks again", async () => {
  await open();
  const jonas = { status: "signedIn", confirmedFor: 0, account: { id: "a3", name: "jonas", admin: false, servers: {}, ownPassword: true } } as const;
  let news = false;
  vi.spyOn(api, "changePassword").mockImplementation(async () => {
    news = true;
    vi.spyOn(api, "session").mockImplementation(async () => {
      if (news) applyEvent({ type: "owner", id: "a1" });
      news = false;
      return jonas;
    });
    return null;
  });
  press("Change password");
  const form = within(await screen.findByRole("dialog", { name: "Change password" }));
  fireEvent.change(form.getByLabelText("Current password"), { target: { value: "old password" } });
  fireEvent.change(form.getByLabelText("New password"), { target: { value: "long enough" } });
  fireEvent.click(form.getByRole("button", { name: "Change password" }));
  await vi.waitFor(() => expect(accountNow()?.name).toBe("jonas"));
});

const CODE = "Code from your authenticator app";
const OTHER = "Someone else is signed in now. Nothing was changed.";
const toastOf = (text: string) => screen.findByText(text, { selector: ".beyToast__message" });
const sendChange = async () => {
  press("Change password");
  const form = within(await screen.findByRole("dialog", { name: "Change password" }));
  fireEvent.change(form.getByLabelText("Current password"), { target: { value: "old password" } });
  fireEvent.change(form.getByLabelText("New password"), { target: { value: "long enough" } });
  fireEvent.click(form.getByRole("button", { name: "Change password" }));
};

test("someone else who signs in between the question who is there and the password change: nothing changes, and the page says so", async () => {
  await open();
  const change = vi.spyOn(api, "changePassword");
  await sendChange();
  await vi.waitFor(() => expect(change).toHaveBeenCalledWith("a4", typed("old password"), "long enough"));
  localStorage.setItem("specula-sample-session", "jonas");
  await toastOf(OTHER);
  expect(accountNow()?.name).toBe("jonas");
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText(/Your password is changed|was not changed/)).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Account" })));
});

test("the same when they signed in before the form was sent", async () => {
  await open();
  const change = vi.spyOn(api, "changePassword");
  localStorage.setItem("specula-sample-session", "jonas");
  await sendChange();
  await toastOf(OTHER);
  expect(change).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Account" })));
});

test("refused for someone else who is gone again: the form stays and can be sent once more", async () => {
  await open();
  vi.spyOn(api, "changePassword").mockRejectedValueOnce(new ApiError("otherAccount"));
  await sendChange();
  await toastOf("Your password was not changed. Try again.");
  expect(screen.queryByText(OTHER)).toBeNull();
  const dialog = screen.getByRole("dialog", { name: "Change password" });
  expect(within(dialog).getByLabelText("Current password")).toHaveProperty("value", "old password");
});

test.each([
  ["the password question", "admin", "confirmPassword", "Confirm"],
  // The next person is no owner, so that is what the backend refuses first.
  ["giving up the owner role", "finja", "giveUpOwner", "Give up role"],
] as const)("%s of the last person closes when someone else signed in meanwhile, and says so", async (_, name, call, button) => {
  await open(name);
  const id = accountNow()!.id;
  let sure: Promise<boolean> | undefined;
  if (call === "giveUpOwner") press("Give up");
  else act(() => void (sure = askPassword({ title: "Sure?" })));
  const dialog = within(await screen.findByRole("alertdialog"));
  const sent = vi.spyOn(api, call);
  fireEvent.change(dialog.getByLabelText("Your password"), { target: { value: "long enough" } });
  if (name === "finja") fireEvent.change(dialog.getByLabelText(CODE), { target: { value: "123456" } });
  fireEvent.click(dialog.getByRole("button", { name: button }));
  await vi.waitFor(() => expect(sent).toHaveBeenCalledWith(id, typed("long enough", name === "finja" ? "123456" : null)));
  localStorage.setItem("specula-sample-session", "jonas");
  await toastOf(OTHER);
  expect([accountNow()?.name, await (sure ?? false)]).toEqual(["jonas", false]);
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Account" })));
});

test.each([
  // Both have a title there that cannot take the focus, and the one of the loading console goes with it.
  ["while their servers still load", "/servers/survival/console", "Console", "finja"],
  ["on a server they cannot see", "/servers/modded/mods", "This server does not exist", "jonas"],
])("focus is on the page for the next person %s", async (_, path, title, next) => {
  localStorage.setItem("specula-sample-session", "admin");
  render(<MemoryRouter initialEntries={[path]} useTransitions={false}><App /></MemoryRouter>);
  await vi.waitFor(() => expect(useStore.getState().loaded).toBe(true));
  const real = api.connect;
  let come = () => {};
  vi.spyOn(api, "connect").mockImplementation((onEvent) => ((come = () => void real(onEvent)), () => {}));
  act(() => void askPassword({ title: "Sure?" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  const sent = vi.spyOn(api, "confirmPassword");
  fireEvent.change(dialog.getByLabelText("Your password"), { target: { value: "long enough" } });
  fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
  await vi.waitFor(() => expect(sent).toHaveBeenCalled());
  localStorage.setItem("specula-sample-session", next);
  await toastOf(OTHER);
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("main")));
  expect(useStore.getState().loaded).toBe(false);
  act(() => come());
  await screen.findByRole("heading", { name: title });
  expect(document.activeElement).toBe(screen.getByRole("main"));
});

const busy = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-busy") === "true";
const off = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-disabled") === "true";

test("ending a session shows on its button, goes once, and its row leaves with the answer", async () => {
  const { rows } = await open();
  const end = hold("endSession");
  // The list that follows stays out: the answer alone takes the row.
  hold("sessions");
  press("Sign out Safari on iPhone");
  expect(busy("Sign out Safari on iPhone")).toBe(true);
  press("Sign out Safari on iPhone");
  expect(end.spy).toHaveBeenCalledOnce();
  expect(rows()).toHaveLength(4);
  expect(screen.queryByText("Safari on iPhone is signed out")).toBeNull();
  await end.pass();
  await screen.findByText("Safari on iPhone is signed out");
  expect(rows()).toHaveLength(3);
  await vi.waitFor(() => expect(document.activeElement).toBe(heading()));
});

test("a session that was not ended stays, and the message says so", async () => {
  const { rows } = await open();
  const end = hold("endSession");
  press("Sign out Safari on iPhone");
  await end.fail();
  await screen.findByText("Safari on iPhone is still signed in");
  expect(rows()).toHaveLength(4);
  expect(busy("Sign out Safari on iPhone")).toBe(false);
});

test("a session that is gone already counts as ended", async () => {
  const { rows } = await open();
  const real = api.endSession;
  vi.spyOn(api, "endSession").mockImplementation(async (id) => {
    await real(id);
    throw new Error("This session is not there");
  });
  press("Sign out Safari on iPhone");
  await screen.findByText("Safari on iPhone is signed out");
  expect(rows()).toHaveLength(3);
  expect(screen.queryByText("Safari on iPhone is still signed in")).toBeNull();
});

test("what the menu started shows on the button of its row", async () => {
  await open();
  const end = hold("endSession");
  fireEvent.contextMenu(screen.getByText("Firefox on Linux"));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
  await vi.waitFor(() => expect(busy("Sign out Firefox on Linux")).toBe(true));
  await end.pass();
  await screen.findByText("Firefox on Linux is signed out");
});

test("everywhere else: the question closes, its button runs, the other rows are off once it takes long", async () => {
  const { rows } = await open();
  const end = hold("endOtherSessions");
  const others = "Sign out everywhere else";
  press(others);
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Sign out" }));
  await vi.waitFor(() => expect(busy(others)).toBe(true));
  await vi.waitFor(() => expect(off("Sign out Safari on iPhone")).toBe(true));
  press("Sign out Safari on iPhone");
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  press(others);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await end.fail();
  await screen.findByText("The other sessions were not ended");
  expect([rows().length, busy(others), off("Sign out Safari on iPhone")]).toEqual([4, false, false]);
  press(others);
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Sign out" }));
  await vi.waitFor(() => expect(end.spy).toHaveBeenCalledTimes(2));
  await end.pass(1);
  await screen.findByText("You are signed out everywhere else");
  expect(rows()).toHaveLength(1);
});

test("signing out of this device waits too, and says when it did not work", async () => {
  const { rows } = await open();
  const out = hold("signOut");
  const here = rows().length;
  const button = () => screen.getAllByRole("button", { name: /^Sign out / })[0];
  const name = button().getAttribute("aria-label")!;
  press(name);
  press(name);
  expect(busy(name)).toBe(true);
  expect(out.spy).toHaveBeenCalledOnce();
  await out.fail();
  await screen.findByText(`${name.replace("Sign out ", "")} is still signed in`);
  expect([rows().length, busy(name)]).toEqual([here, false]);
  press(name);
  await out.pass(1);
  await screen.findByLabelText("Password");
});

test("leaving the page keeps it running, and another account hears nothing of it", async () => {
  await open();
  const end = hold("endSession");
  press("Sign out Safari on iPhone");
  fireEvent.click(screen.getByRole("link", { name: "Settings" }));
  await screen.findByRole("heading", { name: "Settings" });
  fireEvent.click(screen.getByRole("link", { name: "Account" }));
  await vi.waitFor(() => expect(busy("Sign out Safari on iPhone")).toBe(true));
  act(() => startSession({ status: "signedOut" }));
  await end.fail();
  expect(screen.queryByText("Safari on iPhone is still signed in")).toBeNull();
});

test("the sessions have a skeleton, a failed look that tries again, and then the list", async () => {
  const list = hold("sessions");
  localStorage.setItem("specula-sample-session", "admin");
  render(<MemoryRouter initialEntries={["/account"]} useTransitions={false}><App /></MemoryRouter>);
  await screen.findByRole("status", { name: "Loading where you are signed in" });
  expect(document.querySelectorAll(".sessions .loadingRow")).toHaveLength(3);
  await list.fail();
  expect(screen.queryByRole("status", { name: "Loading where you are signed in" })).toBeNull();
  press("Try again");
  expect(busy("Try again")).toBe(true);
  await list.pass(1);
  await screen.findByRole("button", { name: "Sign out Safari on iPhone" });
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("the role waits for the names of the servers, and says when they cannot come", async () => {
  let send!: Parameters<typeof api.connect>[0];
  vi.spyOn(api, "connect").mockImplementation((onEvent) => ((send = onEvent), () => {}));
  await open("jonas");
  const role = () => screen.getByText("Role").closest("dl")!.querySelector("dd")!;
  expect(role().textContent).toBe("Loading servers");
  act(() => send({ type: "lost" }));
  expect(role().textContent).toBe("");
  screen.getByRole("button", { name: "Try again" });
});

test("a second Enter does not send the password change twice", async () => {
  await open();
  const change = hold("changePassword");
  press("Change password");
  const dialog = await screen.findByRole("dialog", { name: "Change password" });
  const form = within(dialog);
  fireEvent.change(form.getByLabelText("Current password"), { target: { value: "old password" } });
  fireEvent.change(form.getByLabelText("New password"), { target: { value: "long enough" } });
  fireEvent.submit(dialog.querySelector("form")!);
  fireEvent.submit(dialog.querySelector("form")!);
  await vi.waitFor(() => expect(change.spy).toHaveBeenCalled());
  expect(form.getByRole("button", { name: "Change password" }).getAttribute("aria-busy")).toBe("true");
  expect(form.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
  await change.fail();
  await screen.findByText("Your password was not changed. Try again.", { selector: ".beyToast__message" });
  expect(form.getByRole("button", { name: "Change password" }).getAttribute("aria-busy")).not.toBe("true");
  expect(change.spy).toHaveBeenCalledOnce();
});

const nameField = () => screen.getByRole("textbox", { name: "Minecraft name" });
const typeName = (value: string) => {
  fireEvent.change(nameField(), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
};

test("an admin changes the Minecraft name in its row, a wrong or taken one says so in the field", async () => {
  await open();
  screen.getByText("Nachtfalter");
  press("Change name");
  expect(document.activeElement).toBe(nameField());
  typeName("a b");
  screen.getByText("A Minecraft name has 3 to 16 letters, digits or underscores");
  typeName("KUPFERKESSEL");
  await screen.findByText("Another account already uses KUPFERKESSEL");
  expect(document.activeElement).toBe(nameField());
  expect(screen.queryByText(/Your Minecraft name is/)).toBeNull();
  typeName(" Birkenrinde ");
  await screen.findByText("Your Minecraft name is Birkenrinde");
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change name" })));
  screen.getByText("Birkenrinde");
  press("Change name");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Change name" }));
});

test("a removed Minecraft name leaves at once, comes back when that fails, and with undo", async () => {
  await open();
  const real = api.setMinecraftName;
  let fail = () => {};
  const spy = vi.spyOn(api, "setMinecraftName").mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  press("Remove");
  screen.getByText("Not set");
  await act(async () => fail());
  await screen.findByText("Your Minecraft name was not removed");
  screen.getByText("Nachtfalter");
  spy.mockImplementation(real);
  press("Remove");
  await screen.findByText("Your Minecraft name is removed");
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Enter name" }));
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await screen.findByText("Nachtfalter");
});

test("a name that was not saved stays typed", async () => {
  await open();
  press("Change name");
  vi.spyOn(api, "setMinecraftName").mockRejectedValue(new Error("no"));
  typeName("Birkenrinde");
  await screen.findByText("Your Minecraft name was not saved");
  expect((nameField() as HTMLInputElement).value).toBe("Birkenrinde");
});

test("the owner has the row too", async () => {
  await open("owner");
  screen.getByText("Kupferkessel");
  screen.getByText("Minecraft name");
});

test.each(["mira", "jonas"])("%s has no use for a Minecraft name, so there is no row", async (name) => {
  await open(name);
  expect(screen.queryByText("Minecraft name")).toBeNull();
});

test("a name set on another device shows here", async () => {
  await open();
  act(() => applyEvent({ type: "minecraftName", name: "Birkenrinde" }));
  screen.getByText("Birkenrinde");
});

const roleLine = () => screen.getByText("Role").nextElementSibling?.textContent;
const title = () => screen.getByRole("heading", { name: "Account" });
const askGiveUp = () => (press("Give up"), screen.findByRole("alertdialog", { name: "Give up your owner role?" }));
/** Each one counts once. */
let code = 200_000;
const type = (dialog: HTMLElement, password: string) => {
  fireEvent.change(within(dialog).getByLabelText("Your password"), { target: { value: password } });
  fireEvent.change(within(dialog).getByLabelText(CODE), { target: { value: String(++code) } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Give up role" }));
};

test("only another owner has the row that gives the role up", async () => {
  for (const [name, has] of [["finja", true], ["owner", false], ["admin", false], ["nora", false], ["jonas", false]] as const) {
    await open(name);
    expect(screen.queryByRole("button", { name: "Give up" }) !== null, name).toBe(has);
    cleanup();
    startSession({ status: "signedOut" });
    useStore.setState({ session: null });
  }
});

test("giving up the owner role: asks every time, says what went wrong, then the row is gone and nobody is signed out here", async () => {
  await open("finja");
  const call = vi.spyOn(api, "giveUpOwner");
  const dialog = await askGiveUp();
  within(dialog).getByText("This always needs your password.");
  type(dialog, "wrong");
  await within(dialog).findByText("Password or code is wrong. Each code works only once.");
  call.mockRejectedValueOnce(new Error("no"));
  type(dialog, "long enough");
  await within(dialog).findByText("You are still an owner. Try again.");
  expect(roleLine()).toBe("Owner");
  type(dialog, "long enough");
  await screen.findByText("You are an admin now and no longer an owner");
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect([roleLine(), screen.queryByRole("button", { name: "Give up" }), accountNow()]).toMatchObject(["Admin", null, { name: "finja", admin: true }]);
  await vi.waitFor(() => expect(document.activeElement).toBe(title()));
});

test("given up in another tab: the open question closes, the row goes and no message is wrong", async () => {
  await open("finja");
  const dialog = await askGiveUp();
  const held = hold("giveUpOwner");
  type(dialog, "long enough");
  await vi.waitFor(() => expect(held.spy).toHaveBeenCalled());
  held.spy.mockRestore();
  // The other tab, whose news did not come yet.
  await act(() => own(api).giveUpOwner("long enough", "654321"));
  await held.fail();
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await vi.waitFor(() => expect(roleLine()).toBe("Admin"));
  expect(screen.queryByRole("button", { name: "Give up" })).toBeNull();
  expect(screen.queryByText(/still an owner/)).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(title()));
});
