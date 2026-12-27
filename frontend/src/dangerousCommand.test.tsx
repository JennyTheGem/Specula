import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, dev } from "./api";
import App from "./App";
import { dangerOf } from "./dangerousCommand";
import i18n from "./i18n";
import { useStore } from "./store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("what is hard to take back is found, also with a slash, a prefix or inside execute", () => {
  const found = (danger: string | null, ...commands: string[]) => expect(commands.filter((one) => dangerOf(one) !== danger)).toEqual([]);
  found("stop", "stop", "/stop", "  stop  ", "minecraft:stop", "execute as @a run stop", "execute if entity @a run execute run stop", "//stop", "STOP", "return run stop");
  found("op", "op Mossfox", "/op @a");
  found("whitelist", "whitelist off", "whitelist   off");
  found("save", "save-off");
  found("everyone", "kick @a", "kill @a[distance=..5]", "minecraft:clear @a", "tp @a 0 80 0", "gamemode creative @a", "whitelist remove @a", "kill @e[type=player]", "kill @a[limit=10]", "execute as @a run kill @s", "execute as @a at @s run tp @s ~ ~9 ~",
    "execute as @a run kill", "execute as @a run tp 0 80 0", "execute as @a run tp Mossfox", "execute as @e[type=item] as @a as @s run kill @s", "execute as @a run execute at @s run kill @s");
  found("all", "kill @e", "kill @e[type=!player]", "kill @e[type = !item, distance=..9]", "kill @e[distance=..9]", "execute as @e run kill @s");
  found(null, "", "/", "list", "say stop", "say @a kick", "op", "whitelist on", "whitelist list", "save-all", "save-on", "kick Mossfox", "ban Mossfox griefing", "kill @e[type=item]", "kill @e[distance=..9,type=minecraft:zombie]", "title @a title Hi", "give @a cake", "tp @s 0 80 0", "kill @p", "execute as Mossfox run kill @s", "say execute run stop", "stopsound @a",
    "whitelist add @a", "whitelist remove Mossfox", "kill @e[type = item, distance=..5]", "kill @e[distance=..5, type=item]", "kill @e[nbt={Tags:[a, b]}, type=item]", "kill @e[limit=1,sort=nearest]", "kill @a[name=Mossfox]", "kick Mossfox stop hitting @a", "tp Mossfox @e[tag=home,sort=nearest]", "kill", "tp 0 80 0",
    "execute as @a as @e[type=item] run kill @s", "execute as @a as Mossfox run kill @s", "execute as Mossfox positioned as @a run kill @s", "execute as @a run return 1");
});

const openConsole = async () => {
  render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: ["/servers/survival/console"] })} useTransitions={false} />);
  return screen.findByLabelText<HTMLInputElement>("Command");
};
const send = (line: HTMLInputElement, text: string) => {
  fireEvent.change(line, { target: { value: text } });
  fireEvent.submit(line.form!);
};

test("a dangerous command is sent after a yes only, a no leaves it in the field, others go at once", async () => {
  const sent = vi.spyOn(api, "command").mockResolvedValue();
  const line = await openConsole();
  send(line, "/whitelist off");
  const question = within(await screen.findByRole("alertdialog", { name: "Send whitelist off to Survival?" }));
  question.getByText("Anyone who knows the address can join then.");
  fireEvent.click(question.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect([line.value, sent.mock.calls.length]).toEqual(["/whitelist off", 0]);
  // It was not sent, so the history does not have it.
  fireEvent.keyDown(line, { key: "ArrowUp" });
  expect(line.value).toBe("/whitelist off");

  fireEvent.submit(line.form!);
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Send" }));
  await waitFor(() => expect(sent.mock.calls).toEqual([["survival", "whitelist off"]]));
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(line.value).toBe("");

  await act(async () => send(line, "list"));
  expect(sent).toHaveBeenLastCalledWith("survival", "list");
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

test("a saved command asks too", async () => {
  const sent = vi.spyOn(api, "command").mockResolvedValue();
  await api.saveCommand("survival", { name: "Night shift", command: "kick @a Good night" });
  await openConsole();
  fireEvent.click(await screen.findByRole("button", { name: "Night shift" }));
  const question = within(await screen.findByRole("alertdialog", { name: "Send kick @a Good night to Survival?" }));
  expect(sent).not.toHaveBeenCalled();
  fireEvent.click(question.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(sent.mock.calls).toEqual([["survival", "kick @a Good night"]]));
});
