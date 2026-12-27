import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, dev } from "../api";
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
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open(path = "/accounts") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} useTransitions={false} />);
  if (path === "/accounts") await screen.findByText("mira");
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

test("the owner can hand over to an admin only, a cancel changes nothing, and the page follows", async () => {
  as("owner", 0);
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
  fireEvent.change(within(dialog).getByLabelText("Your password"), { target: { value: "long enough" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Hand over" }));
  await screen.findByText("admin is the owner now");
  await vi.waitFor(() => expect(roles().slice(0, 2)).toEqual(["admin: Owner", "owner: Admin"]));
  expect(buttons("admin")).toEqual([]);
  expect(screen.queryByRole("button", { name: /the owner$/ })).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Accounts" })));
});

test("while it is handed over the button shows it and none can be pressed again", async () => {
  as("owner");
  await api.addAccount({ name: "nils", password: "long enough", admin: true, servers: {} });
  await open();
  const crown = (name: string) => screen.getByRole("button", { name: `Make ${name} the owner` });
  let finish = () => {};
  const call = vi.spyOn(api, "handOver").mockImplementation(() => new Promise((_, reject) => (finish = () => reject(new Error("no")))));
  fireEvent.click(crown("admin"));
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Hand over" }));
  await vi.waitFor(() => expect(crown("admin").getAttribute("data-bey-status")).toBe("loading"));
  await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(crown("nils").getAttribute("aria-disabled")).toBe("true");
  for (const name of ["admin", "nils"]) fireEvent.click(crown(name));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(call).toHaveBeenCalledTimes(1);
  finish();
  await screen.findByText("admin did not become the owner. Try again.");
  await vi.waitFor(() => expect(crown("admin").getAttribute("data-bey-status")).toBeNull());
  expect(crown("nils").getAttribute("aria-disabled")).not.toBe("true");
  call.mockRestore();
});

test("the open page of the new owner follows without a reload", async () => {
  as("admin");
  await open();
  expect(buttons("owner")).toEqual([]);
  as("owner");
  await act(() => api.handOver("a4"));
  await vi.waitFor(() => expect(roles()[0]).toBe("admin: Owner"));
  expect(buttons("owner")).toEqual(["Edit owner", "Make owner the owner", "Remove owner"]);
});

test("the open form of someone who becomes the owner closes for good, and no focus is lost", async () => {
  as("admin");
  await api.addAccount({ name: "nils", password: "long enough", admin: true, servers: {} });
  await open();
  const id = (await api.accounts()).find((a) => a.name === "nils")!.id;
  const edit = screen.getByRole("button", { name: "Edit nils" });
  edit.focus();
  fireEvent.click(edit);
  await screen.findByRole("dialog", { name: "Edit nils" });
  as("owner");
  await act(() => api.handOver(id));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await vi.waitFor(() => expect(document.activeElement?.closest(".serverList")).toBeTruthy());
  // The button in focus goes with the owner's row.
  screen.getByRole("button", { name: "Edit owner" }).focus();
  as("nils");
  await act(() => api.handOver("a1"));
  await screen.findByRole("button", { name: "Edit nils" });
  await vi.waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Accounts" })));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the own account page says Owner, and Admin once it is handed over", async () => {
  as("owner");
  await open("/account");
  await screen.findByRole("heading", { name: "Your account" });
  await vi.waitFor(() => expect(screen.getByText("Role").nextElementSibling?.textContent).toBe("Owner"));
  await act(() => api.handOver("a4"));
  expect(screen.getByText("Role").nextElementSibling?.textContent).toBe("Admin");
});
