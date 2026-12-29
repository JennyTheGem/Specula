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
      fireEvent.click(screen.getByRole("option", { name: role }));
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
