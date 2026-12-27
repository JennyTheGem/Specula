import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import i18n from "../../i18n";
import MapPageSection from "./MapPageSection";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("each switch changes its own setting, and the map opens before it is public", () => {
  const change = vi.fn();
  render(
    <MemoryRouter>
      <MapPageSection server={{ id: "survival" }} values={{ public: false, players: false }} onChange={change} />
    </MemoryRouter>,
  );
  expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/map/survival");
  fireEvent.click(screen.getByRole("switch", { name: "Public" }));
  expect(change).toHaveBeenLastCalledWith({ public: true });
  fireEvent.click(screen.getByRole("switch", { name: "Players on the map" }));
  expect(change).toHaveBeenLastCalledWith({ players: true });
});
