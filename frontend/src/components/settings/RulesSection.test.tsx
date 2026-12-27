import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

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
  const { rerender } = render(<RulesSection values={rules} onChange={sent} />);
  fireEvent.click(screen.getByRole("switch", { name: "Keep items after dying" }));
  const percent = screen.getByLabelText("Percent who must sleep");
  fireEvent.change(percent, { target: { value: "101" } });
  fireEvent.blur(percent);
  expect(sent.mock.calls).toEqual([[{ keepInventory: true }], [{ sleepPercent: 101 }]]);
  expect(percent.getAttribute("aria-invalid")).toBeNull();
  rerender(<RulesSection values={{ ...rules, sleepPercent: 101 }} onChange={sent} />);
  expect(percent.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getAllByText("A whole number from 0 to 100")).not.toHaveLength(0);
});
