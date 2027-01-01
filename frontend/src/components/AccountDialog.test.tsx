import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { typed } from "../api/testOwn";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, ConfirmError, dev } from "../api";
import { toast } from "./beyond/primitives/toast";
import { getToasts } from "./beyond/primitives/toast/toastQueue";
import i18n from "../i18n";
import { startSession, useStore } from "../store";

const ALL = "Admin for all servers";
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
  toast.clear();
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
    admin: () => fireEvent.click(dialog.getByRole("switch", { name: ALL })),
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
const ADMINS = "They can do everything on every server and manage the accounts.";
const THERE = "They can do everything there, such as stopping the server, using the console and deleting backups.";
const cases: [string, string | undefined, (form: Form) => void, string, string][] = [
  ["a new account", undefined, (f) => f.role("Survival", "Helper"), "Add an account for nils?", "They can sign in right away with the password you typed. nils becomes helper on Survival."],
  ["a new admin", undefined, (f) => f.admin(), "Make nils an admin for all servers?", ADMINS],
  ["the password of a moderator", "mira", (f) => f.type("New password", NEXT), "Change mira's password?", AGAIN],
  ["the password of an admin", "admin", (f) => f.type("New password", NEXT), "Change admin's password?", AGAIN],
  ["a new role", "jonas", (f) => f.role("Creative", "Helper"), "Change jonas's roles?", "They are signed out and get the roles you picked. jonas becomes helper on Creative."],
  ["a raised role with a password", "jonas", (f) => (f.role("Survival", "Moderator"), f.type("New password", NEXT)), "Change jonas's roles?", "They are signed out and get the roles you picked. jonas becomes moderator on Survival. The password changes too."],
  ["a taken role with a password", "jonas", (f) => (f.role("Survival", "No access"), f.type("New password", NEXT)), "Change jonas's roles?", "They are signed out and get the roles you picked. jonas loses access to Survival. The password changes too."],
  ["a new admin on a server", undefined, (f) => (f.role("Survival", "Admin"), f.role("Creative", "Helper")), "Make nils an admin on Survival?", `${THERE} nils becomes helper on Creative.`],
  ["a moderator who becomes an admin on two servers", "mira", (f) => (f.role("Survival", "Admin"), f.role("Creative", "Admin")), "Make mira an admin on Survival and Creative?", THERE],
  ["one server raised to admin and one taken, with a password", "mira", (f) => (f.role("Survival", "Admin"), f.role("Creative", "No access"), f.type("New password", NEXT)), "Make mira an admin on Survival?", `${THERE} mira loses access to Creative. The password changes too.`],
  ["two roles at once", "jonas", (f) => (f.role("Creative", "Moderator"), f.role("Modded", "Helper")), "Change jonas's roles?", "They are signed out and get the roles you picked. jonas becomes moderator on Creative and helper on Modded."],
  ["an admin on a server who is lowered, with a password", "nora", (f) => (f.role("Survival", "Moderator"), f.type("New password", NEXT)), "Change nora's roles?", "They are signed out and get the roles you picked. nora becomes moderator on Survival. The password changes too."],
  ["the password of an admin on a server", "nora", (f) => f.type("New password", NEXT), "Change nora's password?", AGAIN],
  ["the admin role is taken, one server stays", "admin", (f) => (f.admin(), f.role("Survival", "Admin")), "Take the admin role for all servers from admin?", "They are signed out and keep only the roles you picked. admin becomes admin on Survival."],
  ["the admin role", "mira", (f) => f.admin(), "Make mira an admin for all servers?", ADMINS],
  ["the admin role with a password", "mira", (f) => (f.admin(), f.type("New password", NEXT)), "Make mira an admin for all servers?", `${ADMINS} The password changes too.`],
  ["the admin role is taken", "admin", (f) => (f.admin(), f.role("Survival", "Helper")), "Take the admin role for all servers from admin?", "They are signed out and keep only the roles you picked. admin becomes helper on Survival."],
  ["the admin role is taken, with a password", "admin", (f) => (f.admin(), f.type("New password", NEXT)), "Take the admin role for all servers from admin?", "They are signed out and keep only the roles you picked. The password changes too."],
  ["roles that wait behind the admin role", "admin", (f) => (f.admin(), f.role("Survival", "Helper"), f.admin()), "Change admin's roles?", "As long as admin is an admin for all servers, the roles you picked do not count."],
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
const isAdmin = (edit: Form) => edit.getByRole("switch", { name: ALL }).getAttribute("aria-checked") === "true";
/** What another admin does meanwhile, and the page hears of it. */
const other = async (id: string, values: Parameters<typeof api.changeAccount>[1]) => {
  await act(() => api.changeAccount(id, values));
};
const one = async (id: string) => (await api.accounts()).find((a) => a.id === id)!;
const said = () => getToasts().map(({ message }) => message);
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
  expect([add.says[0], (await api.accounts()).length]).toEqual(["Add an account for nils?", 7]);
  fireEvent.change(add.dialog.getByLabelText("Your password"), { target: { value: "long enough" } });
  fireEvent.click(add.dialog.getByRole("button", { name: "Add account" }));
  await closed();
  expect((await api.accounts())[7]).toMatchObject({ name: "nils", admin: false, servers: { creative: "helper" } });
});

test("each server offers its own admin role, apart from the switch for all servers", async () => {
  await open();
  const edit = await form("nora");
  expect([isAdmin(edit), picked(edit, "Survival"), picked(edit, "Creative"), picked(edit, "Modded")]).toEqual([false, "Admin", "Helper", "No access"]);
  edit.getByText("Can do everything on every server. Also manages accounts, the Discord bot and new servers.");
  edit.getByText("Admins of one server can do everything there. They cannot change its memory and CPU, pick its Discord server, remove it or manage accounts.");
  fireEvent.click(edit.getByRole("combobox", { name: "Creative" }));
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["No access", "Helper", "Moderator", "Admin"]);
});

test("with an old sign in a moderator becomes an admin on a server only with the password, and lowering one asks nothing", async () => {
  as("owner", 0);
  await open();
  const nora = await form("nora");
  nora.role("Survival", "Moderator");
  nora.save();
  await closed();
  expect(await one("a6")).toMatchObject({ admin: false, servers: { survival: "moderator", creative: "helper" } });
  const mira = await form("mira");
  mira.role("Survival", "Admin");
  mira.save();
  const { says, dialog } = await question();
  expect([says[0], (await one("a2")).servers.survival]).toEqual(["Make mira an admin on Survival?", "moderator"]);
  fireEvent.change(dialog.getByLabelText("Your password"), { target: { value: "long enough" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await closed();
  expect(await one("a2")).toMatchObject({ admin: false, servers: { survival: "admin", creative: "moderator" } });
});

test("while roles are saved the button waits, and when it fails they stay picked", async () => {
  await open();
  const edit = await form("jonas");
  edit.role("Creative", "Admin");
  let fail = () => {};
  const send = vi.spyOn(api, "changeAccount").mockReturnValue(new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  edit.save();
  edit.save();
  await vi.waitFor(() => expect(edit.getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(true));
  await act(async () => fail());
  await vi.waitFor(() => expect(edit.getByRole("button", { name: "Cancel" }).hasAttribute("disabled")).toBe(false));
  expect(send).toHaveBeenCalledTimes(1);
  expect(said()).toEqual(["The changes were not saved. Try again."]);
  expect([picked(edit, "Survival"), picked(edit, "Creative")]).toEqual(["Helper", "Admin"]);
  send.mockRestore();
  edit.save();
  await closed();
  expect((await one("a3")).servers).toEqual({ survival: "helper", creative: "admin" });
});

test("the roles saved behind the admin role are named when it is taken", async () => {
  await other("a2", { admin: true });
  await open();
  const edit = await form("mira");
  edit.admin();
  edit.role("Creative", "Admin");
  vi.spyOn(api, "changeAccount").mockRejectedValue(new ConfirmError());
  edit.save();
  expect((await question()).says[1]).toBe("They are signed out and keep only the roles you picked. mira becomes admin on Creative and moderator on Survival.");
});

test("in German the question names the servers too", async () => {
  await open();
  const edit = await form("mira");
  edit.role("Survival", "Admin");
  edit.role("Creative", "No access");
  edit.role("Modded", "Helper");
  vi.spyOn(api, "changeAccount").mockRejectedValue(new ConfirmError());
  await act(() => i18n.changeLanguage("de"));
  fireEvent.click(edit.getByRole("button", { name: "Speichern" }));
  expect((await question()).says).toEqual([
    "mira zum Admin auf Survival machen?",
    "Das Konto darf dort dann alles, zum Beispiel den Server stoppen, die Konsole benutzen und Backups löschen. mira wird Helfer auf Modded. mira verliert den Zugriff auf Creative.",
  ]);
});

test("roles picked for someone who is an admin by now are asked about as that", async () => {
  await open();
  const edit = await form("mira");
  edit.role("Creative", "No access");
  await other("a2", { admin: true });
  await vi.waitFor(() => expect(isAdmin(edit)).toBe(true));
  dev!.expirePassword();
  edit.save();
  expect((await question()).says).toEqual(["Change mira's roles?", "As long as mira is an admin for all servers, the roles you picked do not count."]);
});

test("the focus goes to the switch when the role in use leaves, because another admin made them one", async () => {
  await open();
  const edit = await form("mira");
  edit.getByRole("combobox", { name: "Creative" }).focus();
  await other("a2", { admin: true });
  await vi.waitFor(() => expect(edit.queryByRole("combobox")).toBeNull());
  expect(document.activeElement).toBe(edit.getByRole("switch", { name: ALL }));
});

test.each(["switch", "combobox"] as const)("an admin role switched off before they became an owner counts no more, the rest is saved, and the focus on a %s stays in the form", async (used) => {
  await open();
  const edit = await form("admin");
  edit.admin();
  edit.type("New password", NEXT);
  const role = edit.getByRole("switch");
  (used === "switch" ? role : edit.getByRole("combobox", { name: "Creative" })).focus();
  await act(() => api.giveOwner("a4", typed("long enough")));
  await vi.waitFor(() => expect(isAdmin(edit)).toBe(true));
  expect(edit.queryByRole("combobox")).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(role));
  const sent = vi.spyOn(api, "changeAccount");
  edit.save();
  await closed();
  expect(sent.mock.calls).toEqual([["a4", { password: NEXT }]]);
  expect(await one("a4")).toMatchObject({ admin: true, coOwner: true, ownPassword: false });
});

test("what was picked before they became an owner does not come back once that role is taken again, and none of it is sent", async () => {
  await open();
  const edit = await form("admin");
  edit.admin();
  edit.role("Creative", "Helper");
  await act(() => api.giveOwner("a4", typed("long enough")));
  await vi.waitFor(() => expect(isAdmin(edit)).toBe(true));
  await act(() => api.takeOwner("a4", typed("long enough")));
  await vi.waitFor(() => expect(edit.getByRole("switch").getAttribute("aria-readonly")).toBeNull());
  expect(isAdmin(edit)).toBe(true);
  const sent = vi.spyOn(api, "changeAccount");
  edit.save();
  await closed();
  expect(sent).not.toHaveBeenCalled();
  expect(await one("a4")).toMatchObject({ admin: true, servers: {} });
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

const BOX = /^Also take operator in the game away from Mossfox on /;
/** Mossfox is an operator on Survival and Creative, Creative is off. */
async function named() {
  as("admin");
  await api.setMinecraftName("Mossfox");
  as("owner");
}
const isOp = (id: string) => useStore.getState().real.find((server) => server.id === id)!.operators.includes("Mossfox");

test("the box is there only while the admin role is being taken, and keeps its tick", async () => {
  await open();
  const nowhere = await form("admin");
  nowhere.admin();
  expect(nowhere.queryByRole("checkbox")).toBeNull();
  await nowhere.close();
  await act(() => named());
  await act(() => api.accounts());
  const edit = await form("admin");
  expect(edit.queryByRole("checkbox")).toBeNull();
  edit.admin();
  expect(edit.getByRole("checkbox", { name: "Also take operator in the game away from Mossfox on Survival and Creative" }).getAttribute("aria-checked")).toBe("true");
  fireEvent.click(edit.getByRole("checkbox"));
  edit.admin();
  expect(edit.queryByRole("checkbox")).toBeNull();
  edit.admin();
  expect(edit.getByRole("checkbox").getAttribute("aria-checked")).toBe("false");
  const deop = vi.spyOn(api, "deop");
  edit.save();
  await closed();
  expect([deop.mock.calls, isOp("survival"), (await one("a4")).admin]).toEqual([[], true, false]);
});

test("taking the role takes operator away once the account is changed, and the box stays until the form closes", async () => {
  await named();
  await open();
  const { deop } = api;
  let go!: () => void;
  const wait = new Promise<void>((resolve) => (go = resolve));
  const call = vi.spyOn(api, "deop").mockImplementation(async (id, player) => (expect((await one("a4")).admin).toBe(false), await wait, deop(id, player)));
  const change = vi.spyOn(api, "changeAccount");
  const edit = await form("admin");
  edit.admin();
  edit.save();
  edit.save();
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2), 3000);
  expect(change).toHaveBeenCalledExactlyOnceWith("a4", { admin: false });
  // The page knows by now that the role is gone.
  await vi.waitFor(() => expect(screen.getByText("admin").closest("li")!.textContent).not.toContain("Admin"));
  expect(edit.getByRole("checkbox", { name: BOX }).getAttribute("aria-readonly")).toBe("true");
  expect(edit.getByRole("button", { name: "Save" }).getAttribute("aria-busy")).toBe("true");
  await act(async () => go());
  await closed();
  expect([isOp("survival"), isOp("creative")]).toEqual([false, false]);
});

test("a server that refuses is named after the form closed, and one more try takes it away", async () => {
  await named();
  await open();
  const { deop } = api;
  vi.spyOn(api, "deop").mockImplementationOnce(() => Promise.reject(new Error("no"))).mockImplementation(deop);
  const edit = await form("admin");
  edit.admin();
  edit.save();
  await closed();
  await screen.findByText("It worked for the account, but Mossfox is still an operator on Survival.");
  expect([isOp("survival"), isOp("creative")]).toEqual([true, false]);
  fireEvent.click(screen.getAllByRole("button", { name: "Try again" }).at(-1)!);
  await vi.waitFor(() => expect(isOp("survival")).toBe(false));
});

test("operator stays when the change fails, when the password is not given and when someone made them an admin again", async () => {
  await named();
  await open();
  const deop = vi.spyOn(api, "deop");
  const { changeAccount } = api;
  const edit = await form("admin");
  edit.admin();
  const change = vi.spyOn(api, "changeAccount").mockRejectedValueOnce(new Error("no"));
  edit.save();
  await screen.findByText("The changes were not saved. Try again.");
  change.mockRejectedValueOnce(new ConfirmError());
  await vi.waitFor(() => expect(edit.getByRole("button", { name: "Save" }).getAttribute("aria-busy")).toBeNull());
  edit.save();
  const { dialog } = await question();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(edit.getByRole("checkbox", { name: BOX }).getAttribute("aria-readonly")).not.toBe("true");
  change.mockImplementationOnce(async (id, values) => {
    await changeAccount(id, values);
    await changeAccount(id, { admin: true });
  });
  edit.save();
  await closed();
  expect(deop).not.toHaveBeenCalled();
  expect(isOp("survival")).toBe(true);
});

test("the focus goes to the switch when the box in use leaves, because another admin took the role", async () => {
  await named();
  await open();
  const edit = await form("admin");
  edit.admin();
  edit.getByRole("checkbox", { name: BOX }).focus();
  await other("a4", { admin: false });
  await vi.waitFor(() => expect(edit.queryByRole("checkbox")).toBeNull());
  expect(document.activeElement).toBe(edit.getByRole("switch", { name: ALL }));
});

test("someone who becomes an operator only while it is saved keeps it: there was no box", async () => {
  await open();
  const deop = vi.spyOn(api, "deop");
  const { changeAccount } = api;
  vi.spyOn(api, "changeAccount").mockImplementationOnce(async (id, values) => {
    await changeAccount(id, values);
    await api.command("survival", "op Nachtfalter");
  });
  const edit = await form("admin");
  edit.admin();
  edit.save();
  await closed();
  expect(useStore.getState().real.find(({ id }) => id === "survival")!.operators).toContain("Nachtfalter");
  expect(deop).not.toHaveBeenCalled();
});

test("only the answer gets lost: operator goes all the same, and only a password is still uncertain", async () => {
  await named();
  await open();
  const { changeAccount } = api;
  const lost = async (...args: Parameters<typeof changeAccount>) => {
    await changeAccount(...args);
    throw new Error("The answer got lost");
  };
  const change = vi.spyOn(api, "changeAccount").mockImplementationOnce(lost);
  const edit = await form("admin");
  edit.admin();
  edit.role("Survival", "Helper");
  edit.save();
  await closed();
  await screen.findByText("admin's account was changed");
  expect([isOp("survival"), isOp("creative"), change.mock.calls.length]).toEqual([false, false, 1]);
  await act(async () => {
    await changeAccount("a4", { admin: true });
    await api.command("survival", "op Mossfox");
    await named();
  });
  toast.clear();
  change.mockImplementationOnce(lost);
  const next = await form("admin");
  next.admin();
  next.type("New password", NEXT);
  next.save();
  await screen.findByText("The changes were not saved. Try again.");
  expect([isOp("survival"), screen.queryByText("admin's account was changed")]).toEqual([false, null]);
  await vi.waitFor(() => expect(next.getByRole("button", { name: "Save" }).getAttribute("aria-busy")).toBeNull());
  next.save();
  await closed();
  // The older message is no longer true.
  await vi.waitFor(() => expect(said()).toEqual(["admin's account was changed"]));
});

test("another Minecraft name takes its box along, and the focus goes to the switch", async () => {
  await named();
  await open();
  const edit = await form("admin");
  edit.admin();
  edit.getByRole("checkbox", { name: BOX }).focus();
  await act(async () => {
    as("admin");
    await api.setMinecraftName("Birkenrinde");
    as("owner");
  });
  await vi.waitFor(() => expect(edit.queryByRole("checkbox")).toBeNull());
  expect(document.activeElement).toBe(edit.getByRole("switch", { name: ALL }));
});

test("another admin who signs in while it is saved takes operator from nobody", async () => {
  await named();
  await open();
  const deop = vi.spyOn(api, "deop");
  const { changeAccount } = api;
  let done: (() => void) | undefined;
  vi.spyOn(api, "changeAccount").mockImplementation(async (...args) => {
    await changeAccount(...args);
    await new Promise<void>((resolve) => (done = resolve));
  });
  const edit = await form("admin");
  edit.admin();
  edit.save();
  await vi.waitFor(() => expect(done).toBeTruthy());
  const { session, real } = useStore.getState();
  if (session?.status !== "signedIn") throw new Error("not signed in");
  act(() => startSession({ ...session, account: { ...session.account, id: "someone" } }));
  act(() => useStore.setState({ real }));
  await act(async () => done!());
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(deop).not.toHaveBeenCalled();
});

test("someone else takes the role meanwhile: a password that is still wanted comes first, and other changes that failed are said", async () => {
  await named();
  await open();
  const { changeAccount } = api;
  const deop = vi.spyOn(api, "deop");
  const tooLate = (error: Error) => async (id: string) => {
    await changeAccount(id, { admin: false });
    throw error;
  };
  const change = vi.spyOn(api, "changeAccount").mockImplementationOnce(tooLate(new ConfirmError()));
  const edit = await form("admin");
  edit.admin();
  edit.role("Survival", "Helper");
  edit.save();
  const { dialog } = await question();
  expect(deop).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect([deop.mock.calls.length, isOp("survival")]).toEqual([0, true]);
  await edit.close();
  await act(async () => {
    await changeAccount("a4", { admin: true });
    await named();
  });
  change.mockImplementationOnce(tooLate(new Error("no")));
  const next = await form("admin");
  next.admin();
  next.role("Survival", "Helper");
  next.save();
  await screen.findByText("The changes were not saved. Try again.");
  expect([isOp("survival"), screen.queryByText("admin's account was changed")]).toEqual([false, null]);
});

test("not sure whether it was saved and still an operator: no message says that the account worked", async () => {
  await named();
  await open();
  const { changeAccount } = api;
  vi.spyOn(api, "changeAccount").mockImplementationOnce(async (...args) => {
    await changeAccount(...args);
    throw new Error("The answer got lost");
  });
  const deop = vi.spyOn(api, "deop").mockRejectedValue(new Error("no"));
  const edit = await form("admin");
  edit.admin();
  edit.type("New password", NEXT);
  edit.save();
  const both = ["Mossfox is still an operator on Survival and Creative.", "The changes were not saved. Try again."];
  await vi.waitFor(() => expect(said()).toEqual(both));
  await act(async () => getToasts()[0].action!());
  await vi.waitFor(() => expect([deop.mock.calls.length, said()]).toEqual([4, both]));
});
