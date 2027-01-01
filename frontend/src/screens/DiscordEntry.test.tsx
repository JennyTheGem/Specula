import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "../api";
import App from "../App";
import i18n from "../i18n";
import { useStore } from "../store";

const signIn = (name: string) => localStorage.setItem("specula-sample-session", name === "admin" || name === "owner" ? JSON.stringify({ name, admin: true, typedAt: Date.now() }) : name);

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};
  await i18n.changeLanguage("en");
  localStorage.clear();
  dev!.reset();
  signIn("owner");
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(page = "") {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [`/servers/survival${page}`] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return () => router.state.location.pathname;
}
const nav = async () => within(await screen.findByRole("navigation", { name: "Main" }));
const inNav = (name: string) => within(screen.getByRole("navigation", { name: "Main" })).queryByRole("link", { name });
const line = () => screen.queryByRole("link", { name: "Set up Discord" });
const settled = () => vi.waitFor(() => expect(inNav("Server settings")).not.toBeNull());

test.each(["online", "offline", "refused", "starting"] as const)("with a bot that is %s Discord is in the nav, and no line in the settings", async (kind) => {
  dev!.bot(kind);
  open("/settings");
  await (await nav()).findByRole("link", { name: "Discord" });
  await screen.findByLabelText("Name");
  expect(line()).toBeNull();
});

test("without a bot Discord is a line in the settings, and its page counts as one of them", async () => {
  dev!.bot("none");
  const path = open("/settings");
  await screen.findByRole("link", { name: "Set up Discord" });
  expect(inNav("Discord")).toBeNull();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  fireEvent.click(line()!);
  await screen.findByRole("heading", { name: "Set up the bot" });
  expect(path()).toBe("/servers/survival/discord");
  expect(inNav("Server settings")!.getAttribute("aria-current")).toBe("page");
  cleanup();
  open("/discord");
  await screen.findByRole("heading", { name: "Set up the bot" });
  expect([inNav("Discord"), inNav("Server settings")!.getAttribute("aria-current")]).toEqual([null, "page"]);
});

test("an overall admin reads in the line who sets the bot up, and it has no way there", async () => {
  signIn("admin");
  dev!.bot("none");
  open("/settings");
  await screen.findByText(/The main owner can set one up\.$/);
  expect(line()).toBeNull();
});

test("the line asks before unsaved changes are lost", async () => {
  dev!.bot("none");
  const path = open("/settings");
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Survival 2" } });
  fireEvent.click(await screen.findByRole("link", { name: "Set up Discord" }));
  await screen.findByRole("alertdialog", { name: "Leave without saving?" });
  expect(path()).toBe("/servers/survival/settings");
});

test.each(["mira", "jonas"])("a moderator or helper gets no entry and causes no call: %s", async (name) => {
  signIn(name);
  const asked = vi.spyOn(api, "discord");
  open("/discord");
  await screen.findByRole("heading", { name: "Survival" });
  expect(inNav("Discord")).toBeNull();
  act(() => dev!.bot("none"));
  await act(async () => {});
  expect(asked).not.toHaveBeenCalled();
});

test("a token set or removed by someone else moves the way there at once, and the focus stays in reach", async () => {
  dev!.bot("none");
  open("/settings");
  (await screen.findByRole("link", { name: "Set up Discord" })).focus();
  act(() => dev!.bot("online"));
  await vi.waitFor(() => expect(inNav("Discord")).not.toBeNull());
  expect(line()).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  inNav("Discord")!.focus();
  act(() => dev!.bot("none"));
  await vi.waitFor(() => expect(inNav("Discord")).toBeNull());
  expect(document.activeElement).toBe(inNav("Server settings"));
  expect(line()).not.toBeNull();
});

test("the focus on something else stays when the entry goes", async () => {
  open("/settings");
  const name = await screen.findByLabelText("Name");
  await settled();
  name.focus();
  act(() => dev!.bot("none"));
  await vi.waitFor(() => expect(inNav("Discord")).toBeNull());
  expect(document.activeElement).toBe(name);
});

test("saving a token on the page brings the entry", async () => {
  dev!.bot("none");
  open("/discord");
  fireEvent.change(await screen.findByLabelText("Bot token"), { target: { value: "one.two.three" } });
  expect(inNav("Discord")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save token" }));
  await vi.waitFor(() => expect(inNav("Discord")?.getAttribute("aria-current")).toBe("page"));
  expect(inNav("Server settings")!.getAttribute("aria-current")).toBeNull();
});

test("all pages share one answer", async () => {
  const asked = vi.spyOn(api, "discord");
  open("/settings");
  await screen.findByLabelText("Name");
  fireEvent.click(inNav("Discord")!);
  await screen.findByRole("heading", { name: "Only for Survival" });
  fireEvent.click(inNav("Server settings")!);
  await screen.findByLabelText("Name");
  expect(asked).toHaveBeenCalledTimes(1);
});

test("before the answer, and when there is none, it is as it was the last time", async () => {
  vi.spyOn(api, "discord").mockRejectedValueOnce(new Error("no")).mockReturnValue(new Promise(() => {}));
  open("/settings");
  await screen.findByLabelText("Name");
  expect([inNav("Discord") !== null, line()]).toEqual([true, null]);
  cleanup();
  vi.restoreAllMocks();
  dev!.bot("none");
  open("/settings");
  await screen.findByRole("link", { name: "Set up Discord" });
  cleanup();
  vi.spyOn(api, "discord").mockReturnValue(new Promise(() => {}));
  open("/settings");
  await settled();
  expect(inNav("Discord")).toBeNull();
  await screen.findByRole("link", { name: "Set up Discord" });
});

test("the public pages in the settings say where the bot is set up", async () => {
  dev!.bot("none");
  open("/settings/pages");
  await screen.findByText("What a player sees when they open an invite link");
  await screen.findByText(/^Without a Discord bot, only the button/);
  act(() => dev!.bot("alone"));
  await screen.findByText(/^Without \/whitelist, only the button/);
});
