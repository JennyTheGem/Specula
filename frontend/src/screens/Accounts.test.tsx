import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, dev, type Account } from "../api";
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
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** An admin who has chosen their own password, so they can become the owner. */
async function addAdmin(name: string) {
  const before = localStorage.getItem("specula-sample-session")!;
  await api.addAccount({ name, password: "long enough", admin: true, servers: {} });
  as(name);
  await api.changePassword("long enough", "another long one");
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

test("an admin sees the owner first, without any action", async () => {
  as("admin");
  await api.addAccount({ name: "nils", password: "long enough", admin: true, servers: {} });
  await open();
  expect(buttons("nils")).toEqual(["Edit nils", "Remove nils"]);
  expect(roles().slice(0, 2)).toEqual(["owner: Owner", expect.stringContaining("mira")]);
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
  expect(buttons("admin")).toEqual(["Edit admin", "Make admin the owner", "Remove admin"]);
  expect(buttons("mira")).toEqual(["Edit mira", "Remove mira"]);
  const ask = () => fireEvent.click(screen.getByRole("button", { name: "Make admin the owner" }));
  ask();
  const question = () => screen.findByRole("alertdialog", { name: "Make admin the owner?" });
  fireEvent.click(within(await question()).getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(roles()[0]).toBe("owner: Owner");
  ask();
  const dialog = await question();
  expect(dialog.textContent).toContain("Only admin can make you the owner again.");
  expect(dialog.textContent).toContain("Ask admin first whether they chose their password themselves");
  fireEvent.change(within(dialog).getByLabelText("Your password"), { target: { value: "long enough" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Hand over" }));
  await screen.findByText("admin is the owner now");
  await vi.waitFor(() => expect(roles().slice(0, 2)).toEqual(["admin: Owner", "owner: Admin"]));
  expect(buttons("admin")).toEqual([]);
  expect(screen.queryByRole("button", { name: /the owner$/ })).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Account" })));
});

test("the hand over asks for the password right after it was typed too, and says in the question what went wrong", async () => {
  as("owner");
  await open();
  const crown = screen.getByRole("button", { name: "Make admin the owner" });
  const call = vi.spyOn(api, "handOver");
  crown.focus();
  fireEvent.click(crown);
  const dialog = within(await screen.findByRole("alertdialog", { name: "Make admin the owner?" }));
  const field = dialog.getByLabelText<HTMLInputElement>("Your password");
  dialog.getByText("This always needs your password.");
  const send = (password: string) => {
    fireEvent.change(field, { target: { value: password } });
    fireEvent.click(dialog.getByRole("button", { name: "Hand over" }));
  };
  send("");
  expect(call).not.toHaveBeenCalled();
  send("wrong");
  await dialog.findByText("This password is wrong");
  expect(roles()[0]).toBe("owner: Owner");
  let fail = () => {};
  call.mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  send("long enough");
  // One press is one hand over.
  fireEvent.submit(field.form!);
  expect(call.mock.calls).toEqual([["a4", "wrong"], ["a4", "long enough"]]);
  fail();
  await dialog.findByText("admin did not become the owner. Try again.");
  expect(field.value).toBe("long enough");
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(crown));
  expect(roles()[0]).toBe("owner: Owner");
  call.mockRestore();
});

test("a hand over that was left with the back button still says how it went, and holds up no other question", async () => {
  as("owner");
  const router = await open();
  const ends: Record<string, () => void> = {};
  vi.spyOn(api, "handOver").mockImplementation((_, password) => new Promise((resolve, reject) => {
    ends[password] = () => (password === "works" ? resolve(600_000) : password === "typo" ? resolve(null) : reject(new Error("no")));
  }));
  const send = async (password: string) => {
    fireEvent.click(await screen.findByRole("button", { name: "Make admin the owner" }));
    const dialog = within(await screen.findByRole("alertdialog", { name: "Make admin the owner?" }));
    fireEvent.change(dialog.getByLabelText("Your password"), { target: { value: password } });
    fireEvent.click(dialog.getByRole("button", { name: "Hand over" }));
    await vi.waitFor(() => expect(ends[password]).toBeTruthy());
  };
  const texts = { fails: "admin did not become the owner. Try again.", typo: "admin did not become the owner. Try again.", works: "admin is the owner now" };
  for (const [password, text] of Object.entries(texts)) {
    const said = screen.queryAllByText(text).length;
    await send(password);
    await act(() => router.navigate("/settings"));
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    // Another question can be answered while the old one still waits.
    let other!: Promise<boolean>;
    act(() => void (other = askPassword({ title: "Other" })));
    const cancel = within(await screen.findByRole("alertdialog", { name: "Other" })).getByRole<HTMLButtonElement>("button", { name: "Cancel" });
    expect(cancel.disabled).toBe(false);
    await act(async () => ends[password]());
    await vi.waitFor(() => expect(screen.queryAllByText(text).length, password).toBeGreaterThan(said));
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
  await act(() => api.handOver("a4", "long enough"));
  await vi.waitFor(() => expect(roles()[0]).toBe("admin: Owner"));
  expect(buttons("owner")).toEqual(["Edit owner", "Make owner the owner", "Remove owner"]);
});

test("the open form of someone who becomes the owner closes for good, and no focus is lost", async () => {
  as("admin");
  await addAdmin("nils");
  await open();
  const id = (await api.accounts()).find((a) => a.name === "nils")!.id;
  const edit = screen.getByRole("button", { name: "Edit nils" });
  edit.focus();
  fireEvent.click(edit);
  await screen.findByRole("dialog", { name: "Edit nils" });
  as("owner");
  await act(() => api.handOver(id, "long enough"));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await vi.waitFor(() => expect(document.activeElement?.closest(".serverList")).toBeTruthy());
  // The button in focus goes with the owner's row.
  screen.getByRole("button", { name: "Edit owner" }).focus();
  as("nils");
  await act(() => api.handOver("a1", "long enough"));
  await screen.findByRole("button", { name: "Edit nils" });
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Account" })));
  expect(screen.queryByRole("dialog")).toBeNull();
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
  fireEvent.click(await screen.findByRole("switch", { name: "Admin" }));
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: "another long one" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  const take = await screen.findByRole("alertdialog", { name: "Take the admin role from admin?" });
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

test("the own account page says Owner, and Admin once it is handed over", async () => {
  as("owner");
  await open("/account");
  await screen.findByRole("heading", { name: "Account" });
  await vi.waitFor(() => expect(screen.getByText("Role").nextElementSibling?.textContent).toBe("Owner"));
  await act(() => api.handOver("a4", "long enough"));
  expect(screen.getByText("Role").nextElementSibling?.textContent).toBe("Admin");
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
  fireEvent.click(screen.getByRole("button", { name: "Make admin the owner" }));
  const dialog = within(await screen.findByRole("alertdialog", { name: "Make admin the owner?" }));
  fireEvent.change(dialog.getByLabelText("Your password"), { target: { value: "long enough" } });
  fireEvent.click(dialog.getByRole("button", { name: "Hand over" }));
  await vi.waitFor(() => expect(done).toBeTruthy());
  const said = screen.queryAllByText("admin is the owner now").length;
  act(() => startSession({ status: "signedOut" }));
  await act(async () => done());
  expect(screen.queryAllByText("admin is the owner now")).toHaveLength(said);
});

const WHY = "lotte has to sign in and choose their own password first.";
const crownOf = (name: string) => screen.getByRole("button", { name: `Make ${name} the owner` });

test("an admin whose password someone else set cannot be picked, and the page says why", async () => {
  as("owner");
  await open();
  const call = vi.spyOn(api, "handOver");
  const crown = crownOf("lotte");
  expect(crown.getAttribute("aria-disabled")).toBe("true");
  expect(crown.hasAttribute("disabled")).toBe(false);
  expect(document.getElementById(crown.getAttribute("aria-describedby")!)?.textContent).toBe(WHY);
  expect(row("lotte").textContent).toContain(WHY);
  expect(row("admin").textContent).not.toContain("choose their own password");
  expect(crownOf("admin").getAttribute("aria-disabled")).toBeNull();
  crown.focus();
  expect(document.activeElement).toBe(crown);
  fireEvent.click(crown);
  fireEvent.contextMenu(row("lotte").querySelector(".beyListRow__title")!);
  const item = within(await screen.findByRole("menu")).getByRole("menuitem", { name: /^Hand over ownership/ });
  expect(item.getAttribute("aria-disabled")).toBe("true");
  expect(item.textContent).toContain(WHY);
  fireEvent.click(item);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(call).not.toHaveBeenCalled();
  // The one who can be picked keeps the plain entry.
  fireEvent.contextMenu(row("admin").querySelector(".beyListRow__title")!);
  const plain = await screen.findByRole("menuitem", { name: "Hand over ownership" });
  expect(plain.getAttribute("aria-disabled")).toBeNull();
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
  await act(() => api.changePassword("old password", "long enough"));
  await vi.waitFor(() => expect(crownOf("lotte").getAttribute("aria-disabled")).toBeNull());
  expect(row("lotte").textContent).not.toContain("choose their own password");
  expect(document.activeElement).toBe(crownOf("lotte"));
  as("admin");
  await act(() => api.changeAccount("a5", { admin: true, servers: {}, password: "long enough" }));
  await vi.waitFor(() => expect(crownOf("lotte").getAttribute("aria-disabled")).toBe("true"));
  expect(document.activeElement).toBe(crownOf("lotte"));
});

test("a password set while the question is open is told in it, and is not a wrong one", async () => {
  as("owner");
  await open();
  fireEvent.click(crownOf("admin"));
  const dialog = within(await screen.findByRole("alertdialog", { name: "Make admin the owner?" }));
  localStorage.setItem("specula-sample-session", JSON.stringify({ name: "lotte", admin: true, ownPassword: true, typedAt: Date.now() }));
  await act(() => api.changeAccount("a4", { admin: true, servers: {}, password: "long enough" }));
  as("owner");
  fireEvent.change(dialog.getByLabelText("Your password"), { target: { value: "wrong" } });
  fireEvent.click(dialog.getByRole("button", { name: "Hand over" }));
  await dialog.findByText("admin has to sign in and choose their own password first.");
  expect(dialog.queryByText("This password is wrong")).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(roles()[0]).toBe("owner: Owner");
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
  await vi.waitFor(() => expect(crownOf("nils").getAttribute("aria-disabled")).toBe("true"));
  await from("admin", () => api.removeAccount("a5"));
  await vi.waitFor(() => expect(row("lotte")).toBeUndefined());
});

test("the dev tools change whose password lotte has, both ways", async () => {
  as("owner");
  await open();
  for (const blocked of [null, "true"]) {
    act(() => dev!.swapPassword());
    await vi.waitFor(() => expect(crownOf("lotte").getAttribute("aria-disabled")).toBe(blocked));
  }
});
