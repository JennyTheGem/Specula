import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, dev } from "../api";
import i18n from "../i18n";
import { useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "");
  dev!.reset();
  useStore.setState({ session: null, ended: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("a second Enter does not sign in twice, and a failure gives the button back", async () => {
  render(<MemoryRouter><App /></MemoryRouter>);
  const name = await screen.findByLabelText<HTMLInputElement>("User name");
  let fail!: () => void;
  const signIn = vi.spyOn(api, "signIn").mockImplementation(() => new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  fireEvent.change(name, { target: { value: "admin" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long enough" } });
  fireEvent.submit(name.form!);
  fireEvent.submit(name.form!);
  const button = screen.getByRole("button", { name: "Sign in" });
  expect(signIn).toHaveBeenCalledOnce();
  expect(button.getAttribute("aria-busy")).toBe("true");
  await act(async () => fail());
  screen.getByText("Could not reach Specula. Try again.");
  expect(button.getAttribute("aria-busy")).toBeNull();
});
