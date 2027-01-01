import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { testIcon } from "../../../../shared/testIcon.ts";
import type { GameSettings, Server } from "../../api";
import { createSampleApi } from "../../api/sample";
import { drawIcon } from "../../drawIcon";
import i18n from "../../i18n";
import { gameErrors } from "./gameErrors";
import GameSection from "./GameSection";

vi.mock("../../drawIcon", () => ({ drawIcon: vi.fn() }));

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open(id: string, version = "26.4.1", runs = version, state: Server["state"] = "online") {
  const { game } = await createSampleApi().settings(id);
  const sent = vi.fn<(patch: Partial<GameSettings>) => void>();
  function Page() {
    const [draft, setDraft] = useState<Partial<GameSettings>>({});
    const change = (patch: Partial<GameSettings>) => {
      sent(patch);
      setDraft((now) => ({ ...now, ...patch }));
    };
    return <GameSection server={{ name: "Survival", online: [], onlineKnown: true, version: runs, state }} version={version} values={{ ...game, ...draft }} errors={gameErrors(i18n.t, "game", draft)} onChange={change} />;
  }
  render(<Page />);
  return sent;
}
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const type = (name: string, value: string) => {
  fireEvent.change(field(name), { target: { value } });
  fireEvent.blur(field(name));
};

test("a number past its limits stays and says them, an emptied one comes back", async () => {
  const sent = await open("survival");
  type("View distance", "50");
  expect(field("View distance").value).toBe("50");
  expect(field("View distance").getAttribute("aria-invalid")).toBe("true");
  expect(screen.getAllByText("A whole number from 3 to 32")).not.toHaveLength(0);
  type("View distance", "12");
  expect(field("View distance").getAttribute("aria-invalid")).toBeNull();
  type("View distance", "");
  expect(field("View distance").value).toBe("12");
  expect(sent.mock.calls).toEqual([[{ viewDistance: 50 }], [{ viewDistance: 12 }]]);
});

test("only the changed field is handed on", async () => {
  const sent = await open("survival");
  fireEvent.click(screen.getByRole("switch", { name: "Players can hurt each other" }));
  type("Second line", "Hello");
  expect(sent.mock.calls).toEqual([[{ pvp: false }], [{ messageBottom: "Hello" }]]);
});

test("a pack address has to be https, and without one it cannot be required", async () => {
  await open("survival");
  const required = () => screen.getByRole("switch", { name: "Resource pack required" });
  type("Resource pack address", "http://packs.example.org/a.zip");
  expect(field("Resource pack address").getAttribute("aria-invalid")).toBe("true");
  expect(required()).toHaveProperty("disabled", false);
  type("Resource pack address", "");
  expect(field("Resource pack address").getAttribute("aria-invalid")).toBeNull();
  expect(required()).toHaveProperty("disabled", true);
});

test("the preview shows the message as plain text, without colour codes", async () => {
  await open("survival");
  type("Message in the server list", "§a<b>Hello</b>");
  const preview = screen.getByRole("figure");
  expect(preview.textContent).toContain("<b>Hello</b>");
  expect(preview.textContent).not.toContain("§");
  expect(preview.querySelector("b")).toBeNull();
  expect(preview.textContent).toContain("0/20");
});

test("the preview counts nobody while it is not known who plays", async () => {
  const { game } = await createSampleApi().settings("survival");
  const page = (state: Server["state"], onlineKnown: boolean) => <GameSection server={{ name: "Survival", online: [], onlineKnown, version: "26.4.1", state }} version="26.4.1" values={game} onChange={() => {}} />;
  const { rerender } = render(page("starting", false));
  const name = () => screen.getByRole("figure").querySelector(".serverEntry__name")!.textContent;
  expect(name()).toBe("Survival");
  rerender(page("online", false));
  expect(name()).toBe("Survival");
  rerender(page("online", true));
  expect(name()).toBe("Survival0/20");
});

test("seed and hardcore are only shown, and hardcore holds the difficulty", async () => {
  await open("modded");
  expect(screen.getByText("8678942899319966093").closest("dd")).not.toBeNull();
  expect(screen.queryByLabelText("Hardcore")).toBeNull();
  expect(screen.getByRole("combobox", { name: /Difficulty/ })).toHaveProperty("disabled", true);
});

test("a seed nobody knows is not shown", async () => {
  const { game } = await createSampleApi().settings("survival");
  render(<GameSection server={{ name: "Survival", online: [], onlineKnown: true, version: "26.4.1", state: "offline" }} version="26.4.1" values={{ ...game, seed: "" }} onChange={() => {}} />);
  expect([screen.queryByText("Seed"), screen.queryByText("Hardcore")]).toEqual([null, expect.anything()]);
});

const choose = async (file: File) => {
  const input = screen.getByRole("button", { name: /Choose a picture/ }).parentElement!.querySelector("input")!;
  await act(async () => void fireEvent.change(input, { target: { files: [file] } }));
};
const shown = () => screen.getByRole("figure").querySelector("img")?.getAttribute("src") ?? null;

test("a picked icon shows in the preview and can be removed, with focus staying on the button", async () => {
  const sent = await open("creative");
  const remove = () => screen.getByRole("button", { name: "Remove the server icon" });
  expect(shown()).toBeNull();
  expect(screen.getByRole("img", { name: "No server icon" })).toBeTruthy();
  expect(remove().getAttribute("aria-disabled")).toBe("true");
  vi.mocked(drawIcon).mockResolvedValue(testIcon());
  await choose(new File(["x"], "sheep.png"));
  expect(shown()).toBe(testIcon());
  expect(screen.getByRole("img", { name: "Server icon" })).toBeTruthy();
  remove().focus();
  fireEvent.click(remove());
  expect(shown()).toBeNull();
  expect(document.activeElement).toBe(remove());
  await waitFor(() => expect(document.body.textContent).toContain("Server icon removed"));
  expect(sent.mock.calls).toEqual([[{ icon: testIcon() }], [{ icon: null }]]);
});

test("a picture that takes long to draw loses to a remove and goes into the page as it is by then", async () => {
  const draws: ((icon: string) => void)[] = [];
  vi.mocked(drawIcon).mockImplementation(() => new Promise((resolve) => draws.push(resolve)));
  const { game } = await createSampleApi().settings("survival");
  const [first, second] = [vi.fn(), vi.fn()];
  const page = (onChange: (patch: Partial<GameSettings>) => void) => <GameSection server={{ name: "Survival", online: [], onlineKnown: true, version: "26.4.1", state: "online" }} version="26.4.1" values={{ ...game, icon: testIcon([1, 2, 3]) }} onChange={onChange} />;
  const { rerender, unmount } = render(page(first));
  const said = () => document.body.textContent;

  await choose(new File(["x"], "sheep.png"));
  fireEvent.click(screen.getByRole("button", { name: "Remove the server icon" }));
  await act(async () => draws[0](testIcon()));
  await waitFor(() => expect(said()).toContain("Server icon removed"));
  expect(first.mock.calls).toEqual([[{ icon: null }]]);
  expect(said()).not.toContain("Server icon chosen");

  await choose(new File(["x"], "sheep.png"));
  rerender(page(second));
  await act(async () => draws[1](testIcon()));
  expect(first).toHaveBeenCalledTimes(1);
  expect(second.mock.calls).toEqual([[{ icon: testIcon() }]]);
  await waitFor(() => expect(said()).toContain("Server icon chosen"));

  await choose(new File(["x"], "sheep.png"));
  unmount();
  await act(async () => draws[2](testIcon()));
  expect(second).toHaveBeenCalledTimes(1);
});

test("a file that is no picture or too big says so and changes nothing", async () => {
  const sent = await open("creative");
  vi.mocked(drawIcon).mockRejectedValue(new Error("no picture"));
  await choose(new File(["x"], "notes.txt"));
  expect(screen.getByText("notes.txt does not work as a picture. Try a PNG or JPEG.")).toBeTruthy();
  vi.mocked(drawIcon).mockClear();
  const big = new File(["x"], "big.png");
  Object.defineProperty(big, "size", { value: 20_000_001 });
  await choose(big);
  expect(screen.getByText("big.png is over 20 MB")).toBeTruthy();
  expect(drawIcon).not.toHaveBeenCalled();
  expect(shown()).toBeNull();
  expect(sent).not.toHaveBeenCalled();
});

const NAMES = "Show who is playing in the server list";
const ADDRESSES = "Write IP addresses into the log";
const BLOCKS = "Command blocks";
const checked = (name: string) => screen.getByRole("switch", { name }).getAttribute("aria-checked");

test("the server list, address and command block switches are off for old settings and send only their own key", async () => {
  const sent = await open("survival");
  expect([NAMES, ADDRESSES, BLOCKS].map(checked)).toEqual(["false", "false", "false"]);
  for (const name of [NAMES, ADDRESSES, BLOCKS]) fireEvent.click(screen.getByRole("switch", { name }));
  expect([NAMES, ADDRESSES, BLOCKS].map(checked)).toEqual(["true", "true", "true"]);
  expect(sent.mock.calls).toEqual([[{ showPlayers: true }], [{ logAddresses: true }], [{ commandBlocks: true }]]);
  cleanup();
  await open("creative");
  expect([NAMES, ADDRESSES, BLOCKS].map(checked)).toEqual(["false", "false", "true"]);
});

test("a version that cannot turn names or addresses off says so instead of a switch", async () => {
  const fact = (name: string) => screen.getByText(name).closest("dl")?.textContent;
  const sent = await open("survival", "1.16.5");
  expect([NAMES, ADDRESSES].map((name) => screen.queryByRole("switch", { name }))).toEqual([null, null]);
  expect(fact(NAMES)).toBe(NAMES + "This Minecraft version always shows the names in its server list. They can be hidden from 1.18 on.Always on");
  expect(fact(ADDRESSES)).toBe(ADDRESSES + "This Minecraft version always writes the address of everyone who joins into its log. It can be left out from 1.20.2 on.Always on");
  expect(checked(BLOCKS)).toBe("false");
  expect(sent).not.toHaveBeenCalled();
  cleanup();
  await open("survival", "1.20.1");
  expect(checked(NAMES)).toBe("false");
  expect(screen.queryByRole("switch", { name: ADDRESSES })).toBeNull();
  expect(fact(ADDRESSES)).toContain("Always on");
});

const RULE_ROWS = ["Players can hurt each other", "Monsters", "Nether", "Command blocks"];
const row = (name: string) => screen.getByRole("switch", { name }).closest(".beyField")!.textContent!;
const atOnce = () => RULE_ROWS.map((name) => row(name).includes("Works at once."));
const NOTE = "Minecraft settings apply after the next restart. Only the world rules work at once.";
const NOTE_SOME = "Minecraft settings apply after the next restart. The world rules work at once, and so does every setting that says so.";
const ALL = [true, true, true, true];
const NONE = [false, false, false, false];

test("PvP, monsters, Nether and command blocks say that they work at once where they are world rules", async () => {
  await open("survival", "1.21.9");
  expect(atOnce()).toEqual(ALL);
  expect(row("Monsters")).toBe("MonstersOn peaceful there are none either way. Works at once.");
  expect(row("Players can hurt each other")).toBe("Players can hurt each otherWorks at once.");
  expect(screen.getByText(NOTE_SOME)).toBeTruthy();
  expect(screen.queryByText(NOTE)).toBeNull();
  // No other row of the page claims it.
  expect(document.body.textContent!.split("Works at once.")).toHaveLength(RULE_ROWS.length + 1);
  cleanup();
  await open("survival", "1.21.8");
  expect(atOnce()).toEqual(NONE);
  expect(row("Players can hurt each other")).toBe("Players can hurt each other");
  expect(screen.getByText(NOTE)).toBeTruthy();
  expect(screen.queryByText(NOTE_SOME)).toBeNull();
});

test("while the server runs its version says when they count, on a stopped one the draft's", async () => {
  await open("survival", "1.21.11", "1.21.8");
  expect(atOnce()).toEqual(NONE);
  expect(screen.getByText(NOTE)).toBeTruthy();
  for (const state of ["offline", "crashed"] as const) {
    cleanup();
    await open("survival", "1.21.11", "1.21.8", state);
    expect(atOnce()).toEqual(ALL);
    cleanup();
    await open("survival", "1.20.1", "26.4.1", state);
    expect(atOnce()).toEqual(NONE);
  }
});
