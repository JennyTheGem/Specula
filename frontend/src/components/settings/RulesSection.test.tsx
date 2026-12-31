import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Server, WorldRules } from "../../api";
import { createSampleApi } from "../../api/sample";
import i18n from "../../i18n";
import RulesSection from "./RulesSection";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("only the changed rule is handed on, and a wrong number says its limits", async () => {
  const { rules } = await createSampleApi().settings("survival");
  const sent = vi.fn();
  const { rerender } = render(<RulesSection server={{ version: "26.4.1", state: "online" }} version="26.4.1" saved={rules} values={rules} onChange={sent} />);
  fireEvent.click(screen.getByRole("switch", { name: "Keep items after dying" }));
  const percent = screen.getByLabelText("Percent who must sleep");
  fireEvent.change(percent, { target: { value: "101" } });
  fireEvent.blur(percent);
  expect(sent.mock.calls).toEqual([[{ keepInventory: true }], [{ sleepPercent: 101 }]]);
  expect(percent.getAttribute("aria-invalid")).toBeNull();
  rerender(<RulesSection server={{ version: "26.4.1", state: "online" }} version="26.4.1" saved={rules} values={{ ...rules, sleepPercent: 101 }} onChange={sent} />);
  expect(percent.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getAllByText("A whole number from 0 to 100")).not.toHaveLength(0);
});

async function open(version: string, runs = version, state: Server["state"] = "online") {
  const { rules } = await createSampleApi().settings("survival");
  const sent = vi.fn<(patch: Partial<WorldRules>) => void>();
  render(<RulesSection server={{ version: runs, state }} version={version} saved={rules} values={rules} onChange={sent} />);
  return sent;
}
const text = (name: string) => screen.getByText(name).closest(".beyField, .settings__fact")!.textContent!;
const LATER = "Works after the next restart, once the new Minecraft version runs.";
const NOTE = "They work at once, without a restart.";
const NOTE_SOME = "They work at once, without a restart, unless a setting says otherwise.";
const later = () => ["Keep items after dying", "Mobs change blocks", "Fire spreads", "Day and night", "Changing weather", "Phantoms", "Percent who must sleep"].filter((name) => text(name).includes(LATER));

test("a rule the version does not have is a fact with the reason, not a control", async () => {
  const sent = await open("1.12.2");
  expect(text("Phantoms")).toBe("PhantomsThis Minecraft version has no rule for phantoms. There is one from 1.15 on.Not in this version");
  expect(text("Percent who must sleep")).toBe("Percent who must sleepIn this Minecraft version everyone has to sleep to skip the night. A share can be set from 1.17 on.Not in this version");
  expect(screen.queryByRole("switch", { name: "Phantoms" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Percent who must sleep" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Percent who must sleep/ })).toBeNull();
  expect(screen.getByRole("switch", { name: "Changing weather" })).toBeTruthy();
  expect(screen.getAllByRole("switch")).toHaveLength(5);
  expect(sent).not.toHaveBeenCalled();
  cleanup();
  await open("1.10.2");
  expect(text("Changing weather")).toBe("Changing weatherThis Minecraft version always changes the weather. That can be turned off from 1.11 on.Not in this version");
  cleanup();
  await open("1.17");
  expect(screen.getAllByRole("switch")).toHaveLength(6);
  expect(screen.getByLabelText("Percent who must sleep")).toBeTruthy();
  expect(screen.queryByText("Not in this version")).toBeNull();
});

test("the version of the draft says what is missing, also while a newer one runs", async () => {
  await open("1.16.5", "1.20.1");
  expect(text("Percent who must sleep")).toContain("Not in this version");
  expect(later()).toEqual([]);
});

test("a rule the running version does not have yet works after the restart", async () => {
  await open("1.17", "1.12.2");
  expect(later()).toEqual(["Phantoms", "Percent who must sleep"]);
  expect(text("Phantoms")).toBe("PhantomsThey attack players who have not slept for three nights. " + LATER);
  expect(screen.getByRole("switch", { name: "Phantoms" })).toBeTruthy();
  expect(screen.getByLabelText("Percent who must sleep")).toBeTruthy();
  expect(screen.getByText(NOTE_SOME)).toBeTruthy();
  expect(screen.queryByText(NOTE)).toBeNull();
  // Stopped, it starts with the new version anyway.
  for (const state of ["offline", "crashed"] as const) {
    cleanup();
    await open("1.17", "1.12.2", state);
    expect(later()).toEqual([]);
    expect(screen.getByText(NOTE)).toBeTruthy();
  }
  cleanup();
  await open("26.4.1");
  expect(later()).toEqual([]);
  expect(screen.getByText(NOTE)).toBeTruthy();
});

test("a rule that only a newer backend knows is left out", async () => {
  const { rules } = await createSampleApi().settings("survival");
  const values = { ...rules, newRule: true, constructor: true };
  render(<RulesSection server={{ version: "26.4.1", state: "online" }} version="26.4.1" saved={values} values={values} onChange={vi.fn()} />);
  expect(screen.getAllByRole("switch")).toHaveLength(6);
  expect(screen.getByText(NOTE)).toBeTruthy();
});

test("a wrong number goes back to the saved one when its field goes, a right one stays", async () => {
  const { rules } = await createSampleApi().settings("survival");
  const sent = vi.fn();
  const page = (version: string, sleepPercent: number) => <RulesSection server={{ version: "1.12.2", state: "offline" }} version={version} saved={rules} values={{ ...rules, sleepPercent }} onChange={sent} />;
  const { rerender } = render(page("1.17", 101));
  rerender(page("1.12.2", 40));
  expect(sent).not.toHaveBeenCalled();
  rerender(page("1.12.2", 101));
  expect(sent.mock.calls).toEqual([[{ sleepPercent: rules.sleepPercent }]]);
});
