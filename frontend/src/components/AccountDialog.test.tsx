import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, ConfirmError, dev } from "../api";
import i18n from "../i18n";
import { useStore } from "../store";

const as = (name: string, typedAt = Date.now()) => localStorage.setItem("specula-sample-session", JSON.stringify({ name, admin: true, typedAt }));

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
  as("owner");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open() {
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/accounts"] })} useTransitions={false} />);
  await screen.findByText("mira");
}
/** The open form of someone, or the one that adds an account. */
async function form(name?: string) {
  fireEvent.click(screen.getByRole("button", { name: name ? `Edit ${name}` : "Add account" }));
  const dialog = within(await screen.findByRole("dialog"));
  const button = name ? "Save" : "Add account";
  return {
    ...dialog,
    type: (label: string, value: string) => fireEvent.change(dialog.getByLabelText(label), { target: { value } }),
    admin: () => fireEvent.click(dialog.getByRole("switch", { name: "Admin" })),
    role(server: string, role: string) {
      fireEvent.click(dialog.getByRole("combobox", { name: server }));
      // The last one's list can still be closing.
      fireEvent.click(screen.getAllByRole("option", { name: role }).at(-1)!);
    },
    save: () => fireEvent.click(dialog.getByRole("button", { name: button })),
    close: async () => {
      fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
      await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    },
  };
}
type Form = Awaited<ReturnType<typeof form>>;
/** The password question: its title and what stands below it. */
async function question() {
  const dialog = await screen.findByRole("alertdialog");
  const text = (id: string) => document.getElementById(dialog.getAttribute(id)!)?.textContent;
  return { says: [text("aria-labelledby"), text("aria-describedby")], dialog: within(dialog) };
}

const NEXT = "another long one";
const AGAIN = "They are signed out. After signing in with the new password they have to choose their own.";
const ADMINS = "Admins can do everything on every server and manage the accounts.";
const cases: [string, string | undefined, (form: Form) => void, string, string][] = [
  ["a new account", undefined, (f) => f.role("Survival", "Helper"), "Add an account for nils?", "They can sign in right away with the password you typed."],
  ["a new admin", undefined, (f) => f.admin(), "Make nils an admin?", ADMINS],
  ["the password of a moderator", "mira", (f) => f.type("New password", NEXT), "Change mira's password?", AGAIN],
  ["the password of an admin", "admin", (f) => f.type("New password", NEXT), "Change admin's password?", AGAIN],
  ["a new role", "jonas", (f) => f.role("Creative", "Helper"), "Change jonas's roles?", "They are signed out and get the roles you picked."],
  ["a raised role with a password", "jonas", (f) => (f.role("Survival", "Moderator"), f.type("New password", NEXT)), "Change jonas's roles?", "They are signed out and get the roles you picked. The password changes too."],
  ["a taken role with a password", "jonas", (f) => (f.role("Survival", "No access"), f.type("New password", NEXT)), "Change jonas's roles?", "They are signed out and get the roles you picked. The password changes too."],
  ["the admin role", "mira", (f) => f.admin(), "Make mira an admin?", ADMINS],
  ["the admin role with a password", "mira", (f) => (f.admin(), f.type("New password", NEXT)), "Make mira an admin?", `${ADMINS} The password changes too.`],
  ["the admin role is taken", "admin", (f) => (f.admin(), f.role("Survival", "Helper")), "Take the admin role from admin?", "They are signed out and keep only the roles you picked."],
  ["the admin role is taken, with a password", "admin", (f) => (f.admin(), f.type("New password", NEXT)), "Take the admin role from admin?", "They are signed out and keep only the roles you picked. The password changes too."],
  ["roles that wait behind the admin role", "admin", (f) => (f.admin(), f.role("Survival", "Helper"), f.admin()), "Change admin's roles?", "As long as admin is an admin, the roles you picked do not count."],
];

test("the password question says what it is about", async () => {
  // Whatever it is, the backend wants the password for it.
  for (const call of ["addAccount", "changeAccount"] as const) vi.spyOn(api, call).mockRejectedValue(new ConfirmError());
  await open();
  for (const [what, name, fill, title, text] of cases) {
    const edit = await form(name);
    if (!name) {
      edit.type("User name", "nils");
      edit.type("Password", NEXT);
    }
    fill(edit);
    edit.save();
    const { says, dialog } = await question();
    expect([what, ...says]).toEqual([what, title, text]);
    expect(dialog.getByRole("button", { name: name ? "Save" : "Add account" })).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await edit.close();
  }
  expect(screen.queryByText("The changes were not saved. Try again.")).toBeNull();
});

const picked = (edit: Form, server: string) => edit.getByRole("combobox", { name: server }).textContent;
const isAdmin = (edit: Form) => edit.getByRole("switch", { name: "Admin" }).getAttribute("aria-checked") === "true";
/** What another admin does meanwhile, and the page hears of it. */
const other = async (id: string, values: Parameters<typeof api.changeAccount>[1]) => {
  await act(() => api.changeAccount(id, values));
};
const one = async (id: string) => (await api.accounts()).find((a) => a.id === id)!;
const closed = () => vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

test("only what was touched is sent, and what was put back counts as not touched", async () => {
  await open();
  const call = vi.spyOn(api, "changeAccount").mockResolvedValue();
  const sends = async (name: string, fill: (form: Form) => void, ...expected: unknown[]) => {
    call.mockClear();
    const edit = await form(name);
    fill(edit);
    edit.save();
    await closed();
    expect(call.mock.calls.map(([, values]) => values)).toEqual(expected);
  };
  await sends("mira", () => {});
  await sends("mira", (f) => (f.role("Survival", "No access"), f.role("Survival", "Moderator"), f.admin(), f.admin()));
  await sends("mira", (f) => f.type("New password", NEXT), { password: NEXT });
  await sends("mira", (f) => (f.role("Survival", "No access"), f.role("Modded", "Helper")), { servers: { survival: null, modded: "helper" } });
  await sends("mira", (f) => f.admin(), { admin: true });
  await sends("admin", (f) => f.admin(), { admin: false });
});

test("a role on a server that went while the form was open is not sent and not asked about", async () => {
  await open();
  const edit = await form("mira");
  edit.role("Modded", "Helper");
  edit.type("New password", NEXT);
  await act(() => api.removeServer("modded"));
  await vi.waitFor(() => expect(edit.queryByRole("combobox", { name: "Modded" })).toBeNull());
  dev!.expirePassword();
  const call = vi.spyOn(api, "changeAccount");
  edit.save();
  expect((await question()).says[0]).toBe("Change mira's password?");
  expect(call.mock.calls).toEqual([["a2", { password: NEXT }]]);
});

test("fields nobody touched show what the account is now, touched ones stay", async () => {
  await open();
  const edit = await form("mira");
  edit.role("Modded", "Helper");
  await other("a2", { servers: { survival: "helper", creative: null, modded: "moderator" } });
  await vi.waitFor(() => expect(["Survival", "Creative", "Modded"].map((name) => picked(edit, name))).toEqual(["Helper", "No access", "Helper"]));
  await other("a2", { admin: true });
  await vi.waitFor(() => expect(isAdmin(edit)).toBe(true));
  expect(edit.queryByRole("combobox")).toBeNull();
  await other("a2", { admin: false });
  await vi.waitFor(() => expect(isAdmin(edit)).toBe(false));
  // Put back to what it is now, so the next change shows again.
  edit.role("Modded", "Moderator");
  await other("a2", { servers: { modded: null } });
  await vi.waitFor(() => expect(picked(edit, "Modded")).toBe("No access"));
  edit.admin();
  await other("a2", { servers: { survival: null } });
  expect(isAdmin(edit)).toBe(true);
  // Gone: the last that was known stays.
  await act(() => api.removeAccount("a2"));
  await vi.waitFor(() => expect(screen.queryByText("mira")).toBeNull());
  edit.admin();
  expect(["Survival", "Creative", "Modded"].map((name) => picked(edit, name))).toEqual(["No access", "No access", "No access"]);
});

test("a new password in an old form brings back neither the roles nor the admin role that another admin took", async () => {
  await open();
  for (const [name, id, taken] of [["mira", "a2", { servers: { survival: null, creative: null } }], ["lotte", "a5", { admin: false }]] as const) {
    const edit = await form(name);
    edit.type("New password", NEXT);
    // The page has not heard of it when it is saved.
    const list = await api.accounts();
    const late = vi.spyOn(api, "accounts").mockResolvedValue(list);
    await other(id, taken);
    edit.save();
    await closed();
    late.mockRestore();
    expect(await one(id)).toMatchObject({ admin: false, ownPassword: false });
    expect((await one(id)).servers).toEqual({});
  }
});

test("the saved roles of an admin show once the switch is off, and null goes out for those set to none", async () => {
  await other("a2", { admin: true });
  await open();
  const edit = await form("mira");
  expect(edit.queryByRole("combobox")).toBeNull();
  edit.admin();
  expect(["Survival", "Creative", "Modded"].map((name) => picked(edit, name))).toEqual(["Moderator", "Moderator", "No access"]);
  edit.role("Creative", "No access");
  const call = vi.spyOn(api, "changeAccount");
  edit.save();
  await closed();
  expect(call).toHaveBeenCalledExactlyOnceWith("a2", { admin: false, servers: { creative: null } });
  expect((await one("a2")).servers).toEqual({ survival: "moderator" });
});

test("with an old sign in giving asks and a cancel changes nothing, taking works at once", async () => {
  as("owner", 0);
  await open();
  const jonas = await form("jonas");
  jonas.role("Survival", "No access");
  jonas.save();
  await closed();
  expect((await one("a3")).servers).toEqual({});

  const again = await form("jonas");
  again.role("Survival", "Moderator");
  again.save();
  const { says, dialog } = await question();
  expect(says[0]).toBe("Change jonas's roles?");
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect([(await one("a3")).servers, picked(again, "Survival")]).toEqual([{}, "Moderator"]);
  await again.close();

  const nils = await form();
  nils.type("User name", "nils");
  nils.type("Password", NEXT);
  nils.role("Creative", "Helper");
  nils.save();
  const add = await question();
  expect([add.says[0], (await api.accounts()).length]).toEqual(["Add an account for nils?", 5]);
  fireEvent.change(add.dialog.getByLabelText("Your password"), { target: { value: "long enough" } });
  fireEvent.click(add.dialog.getByRole("button", { name: "Add account" }));
  await closed();
  expect((await api.accounts())[5]).toMatchObject({ name: "nils", admin: false, servers: { creative: "helper" } });
});

test("roles picked for someone who is an admin by now are asked about as that", async () => {
  await open();
  const edit = await form("mira");
  edit.role("Creative", "No access");
  await other("a2", { admin: true });
  await vi.waitFor(() => expect(isAdmin(edit)).toBe(true));
  dev!.expirePassword();
  edit.save();
  expect((await question()).says).toEqual(["Change mira's roles?", "As long as mira is an admin, the roles you picked do not count."]);
});

test("the focus goes to the switch when the role in use leaves, because another admin made them one", async () => {
  await open();
  const edit = await form("mira");
  edit.getByRole("combobox", { name: "Creative" }).focus();
  await other("a2", { admin: true });
  await vi.waitFor(() => expect(edit.queryByRole("combobox")).toBeNull());
  expect(document.activeElement).toBe(edit.getByRole("switch", { name: "Admin" }));
});

test("the question is about what the account is when it is asked", async () => {
  await open();
  const edit = await form("mira");
  edit.admin();
  edit.type("New password", NEXT);
  // The page has not heard of it yet: another admin made her one.
  const list = await api.accounts();
  vi.spyOn(api, "changeAccount").mockRejectedValue(new ConfirmError());
  vi.spyOn(api, "accounts").mockResolvedValue(list.map((a) => (a.name === "mira" ? { ...a, admin: true } : a)));
  await act(async () => edit.save());
  expect((await question()).says[0]).toBe("Change mira's password?");
});
