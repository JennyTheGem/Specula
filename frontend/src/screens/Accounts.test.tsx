import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, dev, type Account } from "../api";
import { own, typed } from "../api/testOwn";
import { toast } from "../components/beyond/primitives/toast";
import { getToasts } from "../components/beyond/primitives/toast/toastQueue";
import i18n from "../i18n";
import { startSession, useStore } from "../store";
import { askPassword } from "../sure";

const as = (name: string, typedAt = Date.now()) => localStorage.setItem("specula-sample-session", JSON.stringify({ name, admin: true, typedAt }));

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  toast.clear();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** An admin who has chosen their own password, so they can become the owner. */
async function addAdmin(name: string) {
  const before = localStorage.getItem("specula-sample-session")!;
  await api.addAccount({ name, password: "long enough", admin: true, servers: {} });
  as(name);
  await own(api).changePassword("long enough", "another long one");
  localStorage.setItem("specula-sample-session", before);
}

async function open(path = "/accounts") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} useTransitions={false} />);
  if (path === "/accounts") await screen.findByText("mira");
  return router;
}
const rows = () => screen.getAllByRole("listitem").filter((row) => row.closest(".serverList"));
const row = (name: string) => rows().find((one) => one.querySelector(".beyListRow__title")?.textContent === name)!;
const buttons = (name: string) => within(row(name)).queryAllByRole("button").map((b) => b.getAttribute("aria-label"));
const roles = () => rows().map((one) => [".beyListRow__title", ".beyListRow__description"].map((part) => one.querySelector(part)?.textContent).join(": "));

const HAND = "Hand over the main owner role";
const GIVE = "Make an owner";
const TAKE = "Take the owner role away";
const crownOf = (name: string) => screen.getByRole("button", { name: `Owner role of ${name}` });
const entries = (menu: HTMLElement) => within(menu).getAllByRole("menuitem").map((item) => item.textContent);
async function crownMenu(name: string) {
  fireEvent.click(crownOf(name));
  return screen.findByRole("menu", { name: `Owner role of ${name}` });
}
const shut = (menu: HTMLElement) => (fireEvent.keyDown(menu, { key: "Escape" }), vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull()));
async function pick(name: string, entry: string) {
  fireEvent.click(within(await crownMenu(name)).getByRole("menuitem", { name: entry }));
  return screen.findByRole("alertdialog");
}
const answer = (dialog: HTMLElement, button: string, password = "long enough") => {
  fireEvent.change(within(dialog).getByLabelText("Your password"), { target: { value: password } });
  fireEvent.click(within(dialog).getByRole("button", { name: button }));
};
const noQuestion = () => vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
const title = () => screen.getByRole("heading", { name: "Account" });
const TO_ADMIN = "Hand over your main owner role to admin?";
const HANDED = "admin is the main owner now. You are still an owner.";

test("an admin sees the owner first, without any action", async () => {
  as("admin");
  await api.addAccount({ name: "nils", password: "long enough", admin: true, servers: {} });
  await open();
  expect(buttons("nils")).toEqual(["Edit nils", "Remove nils"]);
  expect(roles().slice(0, 3)).toEqual(["owner: Main owner", "finja: Owner", expect.stringContaining("mira")]);
  expect(buttons("finja")).toEqual([]);
  expect(buttons("owner")).toEqual([]);
  expect(buttons("admin")).toEqual([]);
  expect(buttons("mira")).toEqual(["Edit mira", "Remove mira"]);
  fireEvent.contextMenu(row("owner").querySelector(".beyListRow__title")!);
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.contextMenu(row("mira").querySelector(".beyListRow__title")!);
  expect(within(await screen.findByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Edit", "Remove account"]);
});

test("the list says on which servers someone is what, admins of a server too", async () => {
  const real = api.accounts;
  const someone = (id: string, servers: Account["servers"]) => ({ id, name: id, admin: false as const, servers, ownPassword: true });
  vi.spyOn(api, "accounts").mockImplementation(async () => [
    ...(await real()),
    someone("nora", { survival: "admin", creative: "helper" }),
    someone("nils", { survival: "admin", creative: "admin" }),
    someone("nico", { survival: "helper", creative: "admin", modded: "moderator" }),
    someone("nobody", {}),
  ]);
  as("admin");
  await open();
  await vi.waitFor(() => expect(roles()).toEqual(expect.arrayContaining(["mira: Moderator on Survival and Creative", "nora: Admin on Survival, helper on Creative", "nils: Admin on Survival and Creative", "nico: Admin on Creative, moderator on Modded, helper on Survival", "nobody: No servers yet", "admin: Admin"])));
  await act(() => i18n.changeLanguage("de"));
  expect(roles()).toEqual(expect.arrayContaining(["mira: Moderator auf Survival und Creative", "nora: Admin auf Survival, Helfer auf Creative", "nico: Admin auf Creative, Moderator auf Modded, Helfer auf Survival", "nobody: Noch keine Server"]));
});

test("the owner can hand over to an admin only, a cancel changes nothing, and the page follows", async () => {
  as("owner");
  await open();
  expect(buttons("admin")).toEqual(["Edit admin", "Owner role of admin", "Remove admin"]);
  expect(buttons("mira")).toEqual(["Edit mira", "Remove mira"]);
  const question = () => pick("admin", HAND);
  fireEvent.click(within(await question()).getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(roles()[0]).toBe("owner: Main owner");
  const dialog = await question();
  expect(within(dialog).getByRole("heading").textContent).toBe(TO_ADMIN);
  expect(dialog.textContent).toContain("You are then not the main owner any more, only an owner. admin can change or remove your account, and only admin can give the role back.");
  expect(dialog.textContent).toContain("Ask first whether admin chose their password themselves");
  answer(dialog, "Hand over main owner");
  await screen.findByText(HANDED);
  await vi.waitFor(() => expect(roles().slice(0, 3)).toEqual(["admin: Main owner", "owner: Owner", "finja: Owner"]));
  expect(buttons("admin")).toEqual([]);
  expect(screen.queryByRole("button", { name: /^Owner role of/ })).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Account" })));
});

test("the hand over asks for the password right after it was typed too, and says in the question what went wrong", async () => {
  as("owner");
  await open();
  const crown = crownOf("admin");
  const call = vi.spyOn(api, "handOver");
  crown.focus();
  const dialog = within(await pick("admin", HAND));
  const field = dialog.getByLabelText<HTMLInputElement>("Your password");
  dialog.getByText("This always needs your password.");
  const send = (password: string) => {
    fireEvent.change(field, { target: { value: password } });
    fireEvent.click(dialog.getByRole("button", { name: "Hand over main owner" }));
  };
  send("");
  expect(call).not.toHaveBeenCalled();
  send("wrong");
  await dialog.findByText("This password is wrong");
  expect(roles()[0]).toBe("owner: Main owner");
  let fail = () => {};
  call.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  send("long enough");
  // One press is one hand over.
  fireEvent.submit(field.form!);
  expect(call.mock.calls).toEqual([["a4", typed("wrong")], ["a4", typed("long enough")]]);
  fail();
  await dialog.findByText("admin did not become the main owner. Try again.");
  expect(field.value).toBe("long enough");
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(crown));
  expect(roles()[0]).toBe("owner: Main owner");
  call.mockRestore();
});

test("a hand over that was left with the back button still says how it went, and holds up no other question", async () => {
  as("owner");
  const router = await open();
  const ends: Record<string, () => void> = {};
  vi.spyOn(api, "handOver").mockImplementation((_, { password }) => new Promise((resolve, reject) => {
    ends[password] = () => (password === "works" ? resolve(600_000) : password === "typo" ? resolve(null) : reject(new Error("no")));
  }));
  const send = async (password: string) => {
    await screen.findByRole("button", { name: "Owner role of admin" });
    answer(await pick("admin", HAND), "Hand over main owner", password);
    await vi.waitFor(() => expect(ends[password]).toBeTruthy());
  };
  const texts = { fails: "admin did not become the main owner. Try again.", typo: "admin did not become the main owner. Try again.", works: HANDED };
  // Only what is seen: the text for screen readers stays.
  const shown = () => [...document.querySelectorAll(".beyToast__message")].map((message) => message.textContent);
  for (const [password, text] of Object.entries(texts)) {
    act(() => toast.clear());
    await vi.waitFor(() => expect(shown()).toEqual([]));
    await send(password);
    await act(() => router.navigate("/settings"));
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    // Another question can be answered while the old one still waits.
    let other!: Promise<boolean>;
    act(() => void (other = askPassword({ title: "Other" })));
    const cancel = within(await screen.findByRole("alertdialog", { name: "Other" })).getByRole<HTMLButtonElement>("button", { name: "Cancel" });
    expect(cancel.disabled).toBe(false);
    await act(async () => ends[password]());
    await vi.waitFor(() => expect(shown(), password).toContain(text));
    expect(screen.getByRole("alertdialog", { name: "Other" })).toBeTruthy();
    fireEvent.click(cancel);
    expect(await other).toBe(false);
    await act(() => router.navigate("/accounts"));
  }
  vi.mocked(api.handOver).mockRestore();
});

test("the open page of the new owner follows without a reload", async () => {
  as("admin");
  await open();
  expect(buttons("owner")).toEqual([]);
  as("owner");
  await act(() => api.handOver("a4", typed("long enough")));
  await vi.waitFor(() => expect(roles()[0]).toBe("admin: Main owner"));
  expect(buttons("owner")).toEqual(["Edit owner", "Owner role of owner", "Remove owner"]);
});

test("the open form of someone who becomes the owner closes for good, and no focus is lost", async () => {
  as("admin");
  await addAdmin("nils");
  await addAdmin("olaf");
  await open();
  const [id, next] = await Promise.all(["nils", "olaf"].map(async (name) => (await api.accounts()).find((a) => a.name === name)!.id));
  const edit = screen.getByRole("button", { name: "Edit nils" });
  edit.focus();
  fireEvent.click(edit);
  await screen.findByRole("dialog", { name: "Edit nils" });
  as("owner");
  await act(() => api.handOver(id, typed("long enough")));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await vi.waitFor(() => expect(document.activeElement?.closest(".serverList")).toBeTruthy());
  // The button in focus goes with the owner's row.
  screen.getByRole("button", { name: "Edit olaf" }).focus();
  as("nils");
  await act(() => api.handOver(next, typed("long enough")));
  await vi.waitFor(() => expect(roles()[0]).toBe("olaf: Main owner"));
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Account" })));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the form an admin has open closes when that person becomes another owner, and no focus is lost", async () => {
  as("owner");
  await addAdmin("nils");
  as("nils");
  await open();
  const edit = screen.getByRole("button", { name: "Edit admin" });
  edit.focus();
  fireEvent.click(edit);
  await screen.findByRole("dialog", { name: "Edit admin" });
  as("owner");
  await act(() => api.giveOwner("a4", typed("long enough")));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect([roles().find((line) => line.startsWith("admin")), buttons("admin")]).toEqual(["admin: Owner", []]);
  await vi.waitFor(() => expect(document.activeElement?.closest(".serverList")).toBeTruthy());
});

test("taking the role from an admin or removing one asks for the password, for others it does not", async () => {
  as("owner", 0);
  const removed = vi.spyOn(api, "removeAccount");
  const changed = vi.spyOn(api, "changeAccount");
  await open();
  const type = async (dialog: HTMLElement, name: string) => {
    fireEvent.change(within(dialog).getByLabelText("Your password"), { target: { value: "long enough" } });
    fireEvent.click(within(dialog).getByRole("button", { name }));
  };
  fireEvent.click(screen.getByRole("button", { name: "Remove mira" }));
  const plain = await screen.findByRole("alertdialog", { name: "Remove mira?" });
  expect(within(plain).queryByLabelText("Your password")).toBeNull();
  fireEvent.click(within(plain).getByRole("button", { name: "Cancel" }));

  fireEvent.click(screen.getByRole("button", { name: "Edit admin" }));
  fireEvent.click(await screen.findByRole("switch", { name: "Admin for all servers" }));
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: "another long one" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const take = await screen.findByRole("alertdialog", { name: "Take the admin role for all servers from admin?" });
  within(take).getByText(/The password changes too/);
  expect(roles()).toContain("admin: Admin");
  await type(take, "Save");
  await vi.waitFor(() => expect(roles()).not.toContain("admin: Admin"));
  expect(changed).toHaveBeenCalledTimes(2);

  await act(() => api.changeAccount("a4", { admin: true, servers: {} }));
  cleanup();
  as("owner", 0);
  useStore.setState({ session: null, servers: [], loaded: false });
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Remove admin" }));
  const gone = await screen.findByRole("alertdialog", { name: "Remove admin?" });
  expect(removed).not.toHaveBeenCalled();
  await type(gone, "Remove account");
  await vi.waitFor(() => expect(row("admin")).toBeUndefined());
});

test("a wrong field gets the focus, the first one first", async () => {
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Add account" }));
  const dialog = await screen.findByRole("dialog");
  const add = within(dialog).getByRole("button", { name: "Add account" });
  add.focus();
  fireEvent.click(add);
  expect(document.activeElement).toBe(within(dialog).getByLabelText("User name"));
  fireEvent.change(within(dialog).getByLabelText("User name"), { target: { value: "wanda" } });
  add.focus();
  fireEvent.click(add);
  expect(document.activeElement).toBe(within(dialog).getByLabelText("Password"));
});

test("an admin can do nothing to another owner in the list, and the main owner cannot switch their admin role off", async () => {
  as("owner");
  await act(() => api.giveOwner("a4", typed("long enough")));
  await addAdmin("nils");
  as("nils");
  await open();
  expect(roles().filter((line) => line.includes("wner"))).toEqual(["owner: Main owner", "admin: Owner", "finja: Owner"]);
  expect([buttons("owner"), buttons("admin"), buttons("lotte")]).toEqual([[], [], ["Edit lotte", "Remove lotte"]]);
  cleanup();
  as("owner");
  await open();
  expect(buttons("admin")).toEqual(["Edit admin", "Owner role of admin", "Remove admin"]);
  const form = async (name: string) => {
    fireEvent.click(screen.getByRole("button", { name: `Edit ${name}` }));
    return within(await screen.findByRole("dialog", { name: `Edit ${name}` }));
  };
  const dialog = await form("admin");
  const role = dialog.getByRole("switch");
  fireEvent.click(role);
  expect([role.getAttribute("aria-readonly"), role.getAttribute("aria-checked")]).toEqual(["true", "true"]);
  dialog.getByText("admin is an owner, so this stays on. Take the owner role away first.");
});

test("the own account page says Main owner, and Owner once it is handed over", async () => {
  as("owner");
  await open("/account");
  await screen.findByRole("heading", { name: "Account" });
  await vi.waitFor(() => expect(screen.getByText("Role").nextElementSibling?.textContent).toBe("Main owner"));
  await act(() => api.handOver("a4", typed("long enough")));
  expect(screen.getByText("Role").nextElementSibling?.textContent).toBe("Owner");
});

test("the list can be loaded again, and the button of a removal runs until it is done", async () => {
  as("owner");
  const list = vi.spyOn(api, "accounts").mockRejectedValue(new Error("no"));
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/accounts"] })} useTransitions={false} />);
  const again = await screen.findByRole("button", { name: "Try again" });
  list.mockRestore();
  fireEvent.click(again);
  await screen.findByText("mira");
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  let fail!: () => void;
  const remove = vi.spyOn(api, "removeAccount").mockImplementation(() => new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  const button = () => within(row("mira")).getByRole("button", { name: "Remove mira" });
  fireEvent.click(button());
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove account" }));
  await vi.waitFor(() => expect(button().getAttribute("aria-busy")).toBe("true"));
  expect(remove).toHaveBeenCalledOnce();
  await act(async () => fail());
  await screen.findByText("mira was not removed");
  expect(button().getAttribute("aria-busy")).not.toBe("true");
});

test("nobody else hears of a hand over that ends after its owner signed out", async () => {
  as("owner");
  await open();
  let done!: () => void;
  vi.spyOn(api, "handOver").mockImplementation(() => new Promise((resolve) => (done = () => resolve(600_000))));
  answer(await pick("admin", HAND), "Hand over main owner");
  await vi.waitFor(() => expect(done).toBeTruthy());
  const said = screen.queryAllByText(HANDED).length;
  act(() => startSession({ status: "signedOut" }));
  await act(async () => done());
  expect(screen.queryAllByText(HANDED)).toHaveLength(said);
});

const WHY = "lotte has to sign in and choose their own password first.";

test("someone whose password another person set gets neither role, and the page says why", async () => {
  as("owner");
  await open();
  const calls = [vi.spyOn(api, "handOver"), vi.spyOn(api, "giveOwner")];
  expect(document.getElementById(crownOf("lotte").getAttribute("aria-describedby")!)?.textContent).toBe(WHY);
  expect(row("lotte").textContent).toContain(WHY);
  expect(row("admin").textContent).not.toContain("choose their own password");
  /** What is disabled, after a click on it. */
  const click = async (menu: HTMLElement) => {
    const off = within(menu).getAllByRole("menuitem").filter((item) => item.getAttribute("aria-disabled")).map((item) => (fireEvent.click(item), item.textContent));
    await shut(menu);
    return off;
  };
  expect(await click(await crownMenu("lotte"))).toEqual([GIVE + WHY, HAND + WHY]);
  fireEvent.contextMenu(row("lotte").querySelector(".beyListRow__title")!);
  expect(await click(await screen.findByRole("menu", { name: "lotte" }))).toEqual([GIVE + WHY, HAND + WHY]);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(calls.map((call) => call.mock.calls)).toEqual([[], []]);
  expect(await click(await crownMenu("admin"))).toEqual([]);
  // Taking does not depend on it.
  await act(() => api.changeAccount("a7", { password: "long enough" }));
  await vi.waitFor(() => expect(row("finja").textContent).toContain("choose their own password"));
  expect(await click(await crownMenu("finja"))).toEqual([expect.stringContaining(HAND)]);
  answer(await pick("finja", TAKE), "Take role away");
  await screen.findByText("finja is an admin now and no longer an owner");
});

test("only the owner reads it in the list", async () => {
  as("admin");
  await open();
  expect(row("lotte").textContent).not.toContain("choose their own password");
});

test("the open page follows when the password changes, in both ways, and the focus stays", async () => {
  as("owner");
  await open();
  crownOf("lotte").focus();
  as("lotte");
  await act(() => own(api).changePassword("old password", "long enough"));
  await vi.waitFor(() => expect(row("lotte").textContent).not.toContain(WHY));
  expect(document.activeElement).toBe(crownOf("lotte"));
  as("admin");
  await act(() => api.changeAccount("a5", { admin: true, servers: {}, password: "long enough" }));
  await vi.waitFor(() => expect(row("lotte").textContent).toContain(WHY));
  expect(document.activeElement).toBe(crownOf("lotte"));
});

test("a password set while the question is open is told in it, and is not a wrong one", async () => {
  as("owner");
  await open();
  const dialog = within(await pick("admin", HAND));
  localStorage.setItem("specula-sample-session", JSON.stringify({ name: "lotte", admin: true, ownPassword: true, typedAt: Date.now() }));
  await act(() => api.changeAccount("a4", { admin: true, servers: {}, password: "long enough" }));
  as("owner");
  fireEvent.change(dialog.getByLabelText("Your password"), { target: { value: "wrong" } });
  fireEvent.click(dialog.getByRole("button", { name: "Hand over main owner" }));
  await dialog.findByText("admin has to sign in and choose their own password first.");
  expect(dialog.queryByText("This password is wrong")).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(roles()[0]).toBe("owner: Main owner");
});

test("an account that someone else adds or removes comes and goes in the open list", async () => {
  as("owner");
  await open();
  const from = async (name: string, work: () => Promise<unknown>) => {
    as(name);
    await act(work);
    as("owner");
  };
  await from("admin", () => api.addAccount({ name: "nils", password: "long enough", admin: true, servers: {} }));
  await vi.waitFor(() => expect(row("nils").textContent).toContain("choose their own password"));
  await from("admin", () => api.removeAccount("a5"));
  await vi.waitFor(() => expect(row("lotte")).toBeUndefined());
});

test("the dev tools change whose password lotte has, both ways", async () => {
  as("owner");
  await open();
  for (const blocked of [false, true]) {
    act(() => dev!.swapPassword());
    await vi.waitFor(() => expect(row("lotte").textContent!.includes(WHY)).toBe(blocked));
  }
});

test("the crown and the menu of the row have the same two entries, the hand over last, behind a line and in red", async () => {
  as("owner");
  await open();
  for (const [name, role] of [["admin", GIVE], ["finja", TAKE]]) {
    const menu = await crownMenu(name);
    expect(entries(menu)).toEqual([role, HAND]);
    const last = within(menu).getByRole("menuitem", { name: HAND });
    expect([last.className.includes("danger"), last.previousElementSibling?.getAttribute("role")]).toEqual([true, "separator"]);
    expect(within(menu).getByRole("menuitem", { name: role }).className).not.toContain("danger");
    await shut(menu);
    fireEvent.contextMenu(row(name).querySelector(".beyListRow__title")!);
    const same = await screen.findByRole("menu", { name });
    expect(entries(same)).toEqual(["Edit", role, "Remove account", HAND]);
    expect(within(same).getByRole("menuitem", { name: HAND }).previousElementSibling?.getAttribute("role")).toBe("separator");
    await shut(same);
  }
});

test("giving and taking the owner role: the list follows, the focus stays on that crown, a wrong password and a failed call are said", async () => {
  as("owner");
  await open();
  for (const [act, entry, button, question, done, failed] of [
    ["giveOwner", GIVE, "Make owner", "Make admin an owner?", "admin is an owner now. You are still the main owner.", "admin did not become an owner. Try again."],
    ["takeOwner", TAKE, "Take role away", "Take the owner role from admin?", "admin is an admin now and no longer an owner", "admin is still an owner. Try again."],
  ] as const) {
    const call = vi.spyOn(api, act);
    const dialog = await pick("admin", entry);
    expect(within(dialog).getByRole("heading").textContent).toBe(question);
    expect(dialog.className).not.toContain("danger");
    answer(dialog, button, "wrong");
    await within(dialog).findByText("This password is wrong");
    call.mockRejectedValueOnce(new Error("no"));
    answer(dialog, button);
    await within(dialog).findByText(failed);
    answer(dialog, button);
    // A second press does nothing.
    fireEvent.submit(within(dialog).getByLabelText<HTMLInputElement>("Your password").form!);
    await screen.findByText(done);
    await noQuestion();
    expect(call).toHaveBeenCalledTimes(3);
    await vi.waitFor(() => expect(roles()[act === "giveOwner" ? 1 : 2]).toBe(act === "giveOwner" ? "admin: Owner" : "mira: Moderator on Survival and Creative"));
    await vi.waitFor(() => expect(document.activeElement).toBe(crownOf("admin")));
  }
});

test("given by right click the focus goes to the crown of that row", async () => {
  as("owner");
  await open();
  fireEvent.contextMenu(row("admin").querySelector(".beyListRow__title")!);
  fireEvent.click(within(await screen.findByRole("menu", { name: "admin" })).getByRole("menuitem", { name: GIVE }));
  answer(await screen.findByRole("alertdialog"), "Make owner");
  await noQuestion();
  await vi.waitFor(() => expect(document.activeElement).toBe(crownOf("admin")));
});

const GONE = "admin's account was changed or removed meanwhile, so this is not possible any more.";
/** What finja does on her own device. */
const byFinja = async (work: () => Promise<unknown>) => {
  const before = localStorage.getItem("specula-sample-session")!;
  localStorage.setItem("specula-sample-session", JSON.stringify({ name: "finja", admin: true, coOwner: true, ownPassword: true, typedAt: Date.now() }));
  await act(work);
  localStorage.setItem("specula-sample-session", before);
};
const LOSES = { removed: () => api.removeAccount("a4"), "no admin any more": () => api.changeAccount("a4", { admin: false, servers: { survival: "helper" } }) };

test.each(Object.entries(LOSES))("an owner question closes and says why when the account is %s", async (_, lose) => {
  for (const entry of [GIVE, HAND]) {
    dev!.reset();
    useStore.setState({ session: null, servers: [], loaded: false });
    as("owner");
    await open();
    await pick("admin", entry);
    await byFinja(lose);
    await noQuestion();
    expect(getToasts().map(({ message }) => message)).toEqual([GONE]);
    await vi.waitFor(() => expect(document.activeElement).toBe(title()));
    cleanup();
    toast.clear();
  }
});

test("the account is removed while its new role is on the way: one message, and none to try again", async () => {
  as("owner");
  await open();
  let fail!: () => void;
  vi.spyOn(api, "giveOwner").mockImplementation(() => new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  const real = api.accounts;
  answer(await pick("admin", GIVE), "Make owner");
  await vi.waitFor(() => expect(fail).toBeTruthy());
  // The news of it did not come yet.
  vi.spyOn(api, "accounts").mockImplementation(async () => (await real()).filter(({ id }) => id !== "a4"));
  await act(async () => fail());
  await noQuestion();
  await act(async () => {});
  expect(getToasts().map(({ message }) => message)).toEqual([GONE]);
});

test("the news that the account is gone comes before its new role fails: no second message to try again", async () => {
  as("owner");
  await open();
  let fail!: () => void;
  vi.spyOn(api, "giveOwner").mockImplementation(() => new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  answer(await pick("admin", GIVE), "Make owner");
  await vi.waitFor(() => expect(fail).toBeTruthy());
  await byFinja(LOSES.removed);
  await noQuestion();
  await act(async () => fail());
  await act(async () => {});
  expect(getToasts().map(({ message }) => message)).toEqual([GONE]);
});

test("an admin's question before removing another admin closes and says why once that one is an owner", async () => {
  as("owner");
  await addAdmin("nils");
  const { id } = (await api.accounts()).find(({ name }) => name === "nils")!;
  as("admin");
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Remove nils" }));
  await screen.findByRole("alertdialog");
  const mine = localStorage.getItem("specula-sample-session")!;
  as("owner");
  await act(() => api.giveOwner(id, typed("long enough")));
  localStorage.setItem("specula-sample-session", mine);
  await noQuestion();
  expect(getToasts().map(({ message }) => message)).toEqual([GONE.replace("admin", "nils")]);
  await vi.waitFor(() => expect(document.activeElement).toBe(title()));
});

test.each(["Cancel", "Remove account"])("the account is gone before %s is pressed: the focus goes to the title", async (button) => {
  as("owner");
  await open();
  const { id } = (await api.accounts()).find(({ name }) => name === "mira")!;
  fireEvent.click(screen.getByRole("button", { name: "Remove mira" }));
  const dialog = await screen.findByRole("alertdialog");
  await byFinja(() => api.removeAccount(id));
  await vi.waitFor(() => expect(screen.queryByText("mira")).toBeNull());
  fireEvent.click(within(dialog).getByRole("button", { name: button }));
  await noQuestion();
  await vi.waitFor(() => expect(document.activeElement).toBe(title()));
  // The answer comes late: its message must not reach the next test.
  if (button === "Remove account") await vi.waitFor(() => expect(said()).toEqual(["mira's account was removed"]), 3000);
});

test("the question before removing or changing another owner closes once someone else is the main owner", async () => {
  for (const typedAt of [0, undefined]) {
    for (const start of [
      () => fireEvent.click(screen.getByRole("button", { name: "Remove finja" })),
      async () => {
        fireEvent.click(screen.getByRole("button", { name: "Edit finja" }));
        fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "another long one" } });
        dev!.expirePassword();
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
      },
    ]) {
      dev!.reset();
      useStore.setState({ session: null, servers: [], loaded: false });
      as("owner", typedAt);
      await open();
      await start();
      await screen.findByRole("alertdialog");
      await act(() => api.handOver("a4", typed("long enough")));
      await vi.waitFor(() => expect(roles()[0]).toBe("admin: Main owner"));
      await noQuestion();
      await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await vi.waitFor(() => expect(document.activeElement).toBe(title()));
      expect(getToasts()).toEqual([]);
      cleanup();
    }
  }
});

test("the hand over offers to make an owner instead: that gives the role, hands nothing over and takes nothing typed along", async () => {
  as("owner");
  await open();
  const [hand, give] = [vi.spyOn(api, "handOver"), vi.spyOn(api, "giveOwner")];
  const first = await pick("admin", HAND);
  expect(first.className).toContain("danger");
  within(first).getByText("You only want admin to be an owner too?");
  fireEvent.change(within(first).getByLabelText("Your password"), { target: { value: "half of it" } });
  fireEvent.click(within(first).getByRole("button", { name: "Make an owner instead" }));
  const second = await screen.findByRole("alertdialog", { name: "Make admin an owner?" });
  const field = within(second).getByLabelText<HTMLInputElement>("Your password");
  expect([field.value, document.activeElement]).toEqual(["", field]);
  expect(second.textContent).toContain("You stay the main owner.");
  expect(within(second).queryByRole("button", { name: "Make an owner instead" })).toBeNull();
  answer(second, "Make owner");
  await vi.waitFor(() => expect(roles().slice(0, 2)).toEqual(["owner: Main owner", "admin: Owner"]));
  expect([hand.mock.calls, give.mock.calls]).toEqual([[], [["a4", typed("long enough")]]]);
  await noQuestion();
  // An owner already: nothing to offer.
  expect(within(await pick("admin", HAND)).queryByText(/You only want/)).toBeNull();
});

test("no way over to the other question while the hand over is on its way", async () => {
  as("owner");
  await open();
  vi.spyOn(api, "handOver").mockImplementation(() => new Promise(() => {}));
  const dialog = await pick("admin", HAND);
  answer(dialog, "Hand over main owner");
  await vi.waitFor(() => expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Make an owner instead" }).disabled).toBe(true));
});

test("someone else is the main owner by now: an open question or crown menu closes, and the focus goes to the title", async () => {
  for (const start of [() => pick("admin", HAND), () => pick("admin", GIVE), () => pick("finja", TAKE), () => crownMenu("admin")]) {
    as("owner");
    dev!.reset();
    useStore.setState({ session: null, servers: [], loaded: false });
    await open();
    await start();
    await act(() => api.handOver("a7", typed("long enough")));
    await noQuestion();
    await vi.waitFor(() => expect(roles().slice(0, 2)).toEqual(["finja: Main owner", "owner: Owner"]));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Owner role of/ })).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(title()));
    expect(buttons("admin")).toEqual(["Edit admin", "Remove admin"]);
    cleanup();
  }
});

test("the role someone got elsewhere meanwhile turns the entry of the open menu, and giving it again changes nothing", async () => {
  as("owner");
  await open();
  const menu = await crownMenu("admin");
  within(menu).getByRole("menuitem", { name: GIVE }).focus();
  await act(() => api.giveOwner("a4", typed("long enough")));
  await vi.waitFor(() => expect(entries(menu)).toEqual([TAKE, HAND]));
  expect(document.activeElement?.textContent).toBe(TAKE);
  await act(() => api.takeOwner("a4", typed("long enough")));
  await vi.waitFor(() => expect(entries(menu)).toEqual([GIVE, HAND]));
  fireEvent.click(within(menu).getByRole("menuitem", { name: GIVE }));
  const dialog = await screen.findByRole("alertdialog");
  await act(() => api.giveOwner("a4", typed("long enough")));
  answer(dialog, "Make owner");
  await screen.findByText("admin is an owner now. You are still the main owner.");
  expect((await api.activity({}, undefined)).entries.filter((entry) => entry.kind === "ownerGiven")).toHaveLength(2);
});

test("the main owner removes another owner, with the password", async () => {
  as("owner", 0);
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Remove finja" }));
  answer(await screen.findByRole("alertdialog", { name: "Remove finja?" }), "Remove account");
  await vi.waitFor(() => expect(row("finja")).toBeUndefined());
});

const BOX = "Also take operator in the game away from Mossfox on Survival and Creative";
/** Mossfox is an operator on Survival and Creative, Creative is off. */
const { deop: realDeop } = api;
async function named() {
  as("admin");
  await api.setMinecraftName("Mossfox");
  as("owner");
}
const operators = (id: string) => useStore.getState().real.find((server) => server.id === id)!.operators;
const isOp = () => ["survival", "creative"].map((id) => operators(id).includes("Mossfox"));
async function askRemove(typedAt?: number) {
  await named();
  as("owner", typedAt);
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Remove admin" }));
  const dialog = await screen.findByRole("alertdialog", { name: "Remove admin?" });
  return { dialog, ...within(dialog), box: () => within(dialog).getByRole("checkbox", { name: BOX }), go: () => fireEvent.click(within(dialog).getByRole("button", { name: "Remove account" })) };
}
const said = () => getToasts().map(({ message }) => message);
const typePassword = (dialog: HTMLElement) => fireEvent.change(within(dialog).getByLabelText("Your password"), { target: { value: "long enough" } });
const removed = () => screen.findByText("admin's account was removed", undefined, { timeout: 3000 });

test("removing an admin takes operator away too, first the account, then each server, and the box is no part of the text", async () => {
  const calls: string[] = [];
  const { removeAccount, deop } = api;
  vi.spyOn(api, "removeAccount").mockImplementation((id) => removeAccount(id).then(() => void calls.push("account")));
  vi.spyOn(api, "deop").mockImplementation((id, player) => (calls.push(`${id} ${player}`), deop(id, player)));
  const ask = await askRemove();
  expect(ask.queryByLabelText("Your password")).toBeNull();
  expect(ask.box().getAttribute("aria-checked")).toBe("true");
  expect(document.getElementById(ask.dialog.getAttribute("aria-describedby")!)!.textContent).not.toContain("Mossfox");
  await vi.waitFor(() => expect(document.activeElement).toBe(ask.getByRole("button", { name: "Cancel" })));
  ask.go();
  ask.go();
  await removed();
  expect(calls).toEqual(["account", "survival Mossfox", "creative Mossfox"]);
  expect(isOp()).toEqual([false, false]);
  expect(screen.queryByText(/still an operator/)).toBeNull();
  expect((await api.activity({}, undefined)).entries.slice(0, 3).map(({ kind }) => kind).sort()).toEqual(["accountRemoved", "deopped", "deopped"]);
});

test("a cancel changes nothing, and without the tick only the account goes", async () => {
  const deop = vi.spyOn(api, "deop");
  const first = await askRemove();
  fireEvent.click(first.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(row("admin")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Remove admin" }));
  const dialog = within(await screen.findByRole("alertdialog"));
  fireEvent.click(dialog.getByRole("checkbox", { name: BOX }));
  fireEvent.click(dialog.getByRole("button", { name: "Remove account" }));
  await removed();
  expect(deop).not.toHaveBeenCalled();
  expect(isOp()).toEqual([true, true]);
});

test("the box stands in the question with the password too, and a wrong one takes nothing away", async () => {
  const deop = vi.spyOn(api, "deop");
  const ask = await askRemove(0);
  expect(ask.box().getAttribute("aria-checked")).toBe("true");
  fireEvent.change(ask.getByLabelText("Your password"), { target: { value: "wrong" } });
  ask.go();
  await ask.findByText("This password is wrong");
  expect(deop).not.toHaveBeenCalled();
  typePassword(ask.dialog);
  ask.go();
  await removed();
  expect(isOp()).toEqual([false, false]);
});

test("a password that is asked for late keeps what was chosen in the box", async () => {
  const deop = vi.spyOn(api, "deop");
  const ask = await askRemove();
  fireEvent.click(ask.box());
  dev!.expirePassword();
  ask.go();
  const late = await vi.waitFor(() => {
    const dialog = screen.getByRole("alertdialog", { name: "Remove admin?" });
    within(dialog).getByLabelText("Your password");
    return dialog;
  }, 3000);
  expect(row("admin")).toBeTruthy();
  expect(within(late).getByRole("checkbox", { name: BOX }).getAttribute("aria-checked")).toBe("false");
  typePassword(late);
  fireEvent.click(within(late).getByRole("button", { name: "Remove account" }));
  await removed();
  expect(deop).not.toHaveBeenCalled();
});

test("a server that does not do it is named, and trying again asks only that one", async () => {
  const { deop } = api;
  let broken = true;
  const call = vi.spyOn(api, "deop").mockImplementation((id, player) => (broken && id === "creative" ? Promise.reject(new Error("no")) : deop(id, player)));
  (await askRemove()).go();
  const text = "It worked for the account, but Mossfox is still an operator on Creative.";
  await screen.findByText(text, undefined, { timeout: 3000 });
  expect(screen.queryByText("admin's account was removed")).toBeNull();
  expect(row("admin")).toBeUndefined();
  expect(isOp()).toEqual([false, true]);
  // Back on Survival by hand: that is not what failed.
  await act(() => api.command("survival", "op mossfox"));
  call.mockClear();
  const again = async () => {
    const button = screen.getAllByRole("button", { name: "Try again" }).at(-1)!;
    fireEvent.click(button);
    fireEvent.click(button);
    await vi.waitFor(() => expect(call).toHaveBeenCalled());
  };
  await again();
  expect(call.mock.calls).toEqual([["creative", "Mossfox"]]);
  broken = false;
  call.mockClear();
  await vi.waitFor(() => expect(useStore.getState().running).toEqual({}));
  await screen.findByText(text);
  await again();
  await screen.findByText("Mossfox is no longer an operator on Creative");
  expect(call.mock.calls).toEqual([["creative", "Mossfox"]]);
  expect(isOp()).toEqual([true, false]);
});

test("the account that is not removed keeps operator", async () => {
  const deop = vi.spyOn(api, "deop");
  const ask = await askRemove();
  vi.spyOn(api, "removeAccount").mockRejectedValue(new Error("no"));
  ask.go();
  await screen.findByText("admin was not removed");
  expect(deop).not.toHaveBeenCalled();
});

test("someone else removes the account first: operator still goes, and where it went meanwhile nothing is sent", async () => {
  const deop = vi.spyOn(api, "deop");
  const ask = await askRemove();
  const { removeAccount } = api;
  vi.spyOn(api, "removeAccount").mockImplementationOnce(async (id) => {
    await removeAccount(id);
    await realDeop("survival", "mossfox");
    throw new Error("This account does not exist");
  });
  ask.go();
  await removed();
  expect(deop.mock.calls).toEqual([["creative", "Mossfox"]]);
});

test("whoever signs in while the account is removed takes nothing away and hears nothing", async () => {
  const deop = vi.spyOn(api, "deop");
  const ask = await askRemove();
  let done!: () => void;
  vi.spyOn(api, "removeAccount").mockImplementation(() => new Promise((resolve) => (done = resolve)));
  ask.go();
  await vi.waitFor(() => expect(done).toBeTruthy());
  // Another admin, whose servers are there already.
  const { session, real } = useStore.getState();
  if (session?.status !== "signedIn") throw new Error("not signed in");
  act(() => startSession({ ...session, account: { ...session.account, id: "someone" } }));
  act(() => useStore.setState({ real }));
  await act(async () => done());
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect([deop.mock.calls, said()]).toEqual([[], []]);
});

test("without a Minecraft name, or as an operator nowhere, there is no box", async () => {
  as("owner");
  await open();
  for (const name of ["lotte", "admin"]) {
    fireEvent.click(screen.getByRole("button", { name: `Remove ${name}` }));
    const dialog = within(await screen.findByRole("alertdialog", { name: `Remove ${name}?` }));
    expect(dialog.queryByRole("checkbox")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  }
});

test("a Minecraft name set while the list is open counts at once", async () => {
  as("owner");
  await open();
  await act(() => named());
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: "Remove admin" }));
  within(await screen.findByRole("alertdialog")).getByRole("checkbox", { name: BOX });
});

test("the open question follows who is an operator where", async () => {
  const ask = await askRemove();
  await act(() => realDeop("creative", "Mossfox"));
  const box = await ask.findByRole("checkbox", { name: "Also take operator in the game away from Mossfox on Survival" });
  box.focus();
  await act(() => api.command("survival", "deop Mossfox"));
  // Gone everywhere: it keeps the focus and sends nothing.
  expect(document.activeElement).toBe(box);
  const deop = vi.spyOn(api, "deop");
  ask.go();
  await removed();
  expect(deop).not.toHaveBeenCalled();
});

/** What the page gets of someone whose admin role is gone. */
function loseRole() {
  const { session, real } = useStore.getState();
  if (session?.status !== "signedIn") throw new Error("not signed in");
  useStore.setState({ session: { ...session, account: { ...session.account, admin: false, owner: undefined, coOwner: undefined } }, real: real.map((server) => ({ ...server, operators: [] })) });
}
const STILL = "It worked for the account, but Mossfox is still an operator on Survival and Creative.";

test("whoever loses the admin role before or while operator is taken away hears where it stayed, without a second try", async () => {
  const { removeAccount } = api;
  const deop = vi.spyOn(api, "deop");
  const first = await askRemove();
  vi.spyOn(api, "removeAccount").mockImplementationOnce(async (id) => (await removeAccount(id), loseRole()));
  first.go();
  await vi.waitFor(() => expect(said()).toEqual([STILL]));
  expect([deop.mock.calls, getToasts()[0].action]).toEqual([[], undefined]);
  cleanup();
  toast.clear();
  dev!.reset();
  useStore.setState({ session: null, servers: [], real: [], loaded: false });
  const second = await askRemove();
  deop.mockImplementation(async () => {
    loseRole();
    throw new Error("Not allowed");
  });
  second.go();
  await vi.waitFor(() => expect(said()).toEqual([STILL]));
  expect([deop.mock.calls.length, getToasts()[0].action]).toEqual([2, undefined]);
});

test("a message says that operator is being taken away, after the row is gone and when it is tried again", async () => {
  const ask = await askRemove();
  let go!: () => void;
  let fail = true;
  const held = () => new Promise<void>((resolve) => (go = resolve));
  let wait = held();
  vi.spyOn(api, "deop").mockImplementation(async (id, player) => (await wait, fail && id === "creative" ? Promise.reject(new Error("no")) : realDeop(id, player)));
  ask.go();
  await vi.waitFor(() => expect(said()).toEqual(["Taking operator away from Mossfox"]));
  expect(row("admin")).toBeUndefined();
  await act(async () => go());
  await vi.waitFor(() => expect(said()).toEqual(["It worked for the account, but Mossfox is still an operator on Creative."]));
  [wait, fail] = [held(), false];
  fireEvent.click(screen.getAllByRole("button", { name: "Try again" }).at(-1)!);
  await vi.waitFor(() => expect(said()).toEqual(["Taking operator away from Mossfox"]));
  await act(async () => go());
  await vi.waitFor(() => expect(said()).toEqual(["Mossfox is no longer an operator on Creative"]));
});

test("messages go with whoever was signed in", async () => {
  vi.spyOn(api, "deop").mockRejectedValue(new Error("no"));
  (await askRemove()).go();
  await vi.waitFor(() => expect(said()).toEqual([STILL]));
  act(() => startSession({ status: "signedOut" }));
  expect(said()).toEqual([]);
});
