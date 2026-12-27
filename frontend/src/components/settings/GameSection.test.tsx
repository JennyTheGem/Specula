import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { GameSettings } from "../../api";
import { createSampleApi } from "../../api/sample";
import i18n from "../../i18n";
import { gameErrors } from "./gameErrors";
import GameSection from "./GameSection";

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

async function open(id: string) {
  const { game } = await createSampleApi().settings(id);
  const sent = vi.fn<(patch: Partial<GameSettings>) => void>();
  function Page() {
    const [draft, setDraft] = useState<Partial<GameSettings>>({});
    const change = (patch: Partial<GameSettings>) => {
      sent(patch);
      setDraft((now) => ({ ...now, ...patch }));
    };
    return <GameSection server={{ name: "Survival", accent: null, online: [] }} values={{ ...game, ...draft }} errors={gameErrors(i18n.t, "game", draft)} onChange={change} />;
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

test("seed and hardcore are only shown, and hardcore holds the difficulty", async () => {
  await open("modded");
  expect(screen.getByText("8678942899319966093").closest("dd")).not.toBeNull();
  expect(screen.queryByLabelText("Hardcore")).toBeNull();
  expect(screen.getByRole("combobox", { name: /Difficulty/ })).toHaveProperty("disabled", true);
});
