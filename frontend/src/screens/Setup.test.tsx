import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, dev, sampleSetupCode } from "../api";
import i18n from "../i18n";
import { useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  useStore.setState({ session: null });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const open = async () => {
  render(<MemoryRouter initialEntries={["/"]}><App /></MemoryRouter>);
  return (await screen.findByRole("textbox", { name: "Setup code" })) as HTMLInputElement;
};
const send = async (field: HTMLInputElement, code: string) => {
  fireEvent.change(field, { target: { value: code } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next" })));
};

test("the setup asks for the code first and loads nothing before it", async () => {
  dev!.setup("code");
  const info = vi.spyOn(api, "setupInfo");
  const sent = vi.spyOn(api, "sendSetupCode");
  const field = await open();
  expect(document.activeElement).toBe(field);
  expect(field.autocomplete).toBe("one-time-code");
  expect(screen.queryByLabelText("User name")).toBeNull();

  await send(field, "k7q");
  screen.getByText("The code has eight letters and numbers", { selector: ".beyField__error span" });
  expect(sent).not.toHaveBeenCalled();

  screen.getByRole("button", { name: "Next" }).focus();
  await send(field, "AAAABBBB");
  await screen.findByText(/This code is wrong/);
  expect(document.activeElement).toBe(field);
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(info).not.toHaveBeenCalled();
  // Back at the first cell, so typing it again replaces it.
  await vi.waitFor(() => expect([field.selectionStart, field.selectionEnd]).toEqual([0, 1]));

  await send(field, ` ${sampleSetupCode!.toLowerCase().replace("-", " - ")}`);
  await screen.findByLabelText("User name");
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  cleanup();
  render(<MemoryRouter><App /></MemoryRouter>);
  await screen.findByLabelText("User name");
});

test("after five wrong codes a wait counts down, and nothing is sent until it is over", async () => {
  dev!.setup("wait");
  const sent = vi.spyOn(api, "sendSetupCode");
  const field = await open();
  await screen.findByText(/Five wrong codes/);
  expect(screen.getByRole("timer").textContent).toMatch(/Next try in (1:00|0:5\d)/);
  await send(field, sampleSetupCode!);
  fireEvent.submit(field.form!);
  expect(sent).not.toHaveBeenCalled();

  const { now } = performance;
  vi.spyOn(performance, "now").mockImplementation(() => now.call(performance) + 60_000);
  await vi.waitFor(() => expect(screen.queryByRole("timer")).toBeNull());
  // It is said a moment after the timer is gone.
  await screen.findByText("You can try again now");
  await send(field, sampleSetupCode!);
  expect(sent).toHaveBeenCalledOnce();
});

test("without an answer the code stays and can be sent again", async () => {
  dev!.setup("code");
  const field = await open();
  dev!.setAnswers({ fail: true });
  await send(field, sampleSetupCode!);
  await screen.findByText(/Could not reach Specula/);
  dev!.setAnswers({ fail: false });
  await send(field, field.value);
  await screen.findByLabelText("User name");
});

test("a setup finished elsewhere meanwhile leads to the sign in", async () => {
  dev!.setup("code");
  const field = await open();
  localStorage.setItem("specula-sample-session", "");
  await send(field, sampleSetupCode!);
  await screen.findByRole("button", { name: "Sign in" });
});

test("a code corrected while the answer is on its way is not called wrong", async () => {
  dev!.setup("code");
  const field = await open();
  await send(field, "AAAABBBB");
  fireEvent.change(field, { target: { value: "AAAABBBC" } });
  expect(field.form!.querySelector("[aria-busy=true]")).not.toBeNull();
  await vi.waitFor(() => expect(field.form!.querySelector("[aria-busy=true]")).toBeNull());
  expect(screen.queryByText(/This code is wrong/)).toBeNull();
  await send(field, "AAAABBBC");
  await screen.findByText(/This code is wrong/);
});

test("the dev tools open the setup before and after its code", async () => {
  dev!.setup("wait");
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Dev tools" }));
  fireEvent.click(await screen.findByRole("button", { name: "Setup, code accepted" }));
  await screen.findByLabelText("User name");
  fireEvent.click(screen.getByRole("button", { name: "Setup, asks for the code" }));
  await screen.findByRole("textbox", { name: "Setup code" });
  expect(screen.queryByRole("timer")).toBeNull();
});
