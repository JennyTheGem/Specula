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
  // Else it reaches into the next test.
  await act(async () => void (await sent.mock.results[0].value));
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

/** Keeps every call of one function waiting until the test lets it through or fails it. */
function hold(name: "setupAccess" | "sendSetupCode" | "finishSetup") {
  const real = api[name] as (...args: unknown[]) => Promise<unknown>;
  const calls: { pass: () => void; fail: () => void }[] = [];
  const spy = vi.spyOn(api, name).mockImplementation(((...args: unknown[]) => new Promise((resolve, reject) => calls.push({ pass: () => resolve(real(...args)), fail: () => reject(new Error("no")) }))) as never);
  return { spy, pass: (i = 0) => act(async () => calls[i].pass()), fail: (i = 0) => act(async () => calls[i].fail()) };
}

test("the setup has a skeleton, a failed look that tries again, and then the code", async () => {
  dev!.setup("code");
  const access = hold("setupAccess");
  render(<MemoryRouter initialEntries={["/"]}><App /></MemoryRouter>);
  await screen.findByRole("status", { name: "Loading Specula" });
  await vi.waitFor(() => expect(access.spy).toHaveBeenCalled());
  await access.fail();
  expect(screen.queryByRole("status", { name: "Loading Specula" })).toBeNull();
  const again = screen.getByRole("button", { name: "Try again" });
  fireEvent.click(again);
  expect(again.getAttribute("aria-busy")).toBe("true");
  await access.pass(1);
  await screen.findByRole("textbox", { name: "Setup code" });
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("finished elsewhere while it loads, the setup leads to the sign in", async () => {
  dev!.setup("code");
  const access = hold("setupAccess");
  render(<MemoryRouter initialEntries={["/"]}><App /></MemoryRouter>);
  await vi.waitFor(() => expect(access.spy).toHaveBeenCalled());
  localStorage.setItem("specula-sample-session", "");
  await access.pass();
  await screen.findByRole("button", { name: "Sign in" });
});

test("a second Enter does not send the code twice", async () => {
  dev!.setup("code");
  const field = await open();
  const sent = hold("sendSetupCode");
  fireEvent.change(field, { target: { value: sampleSetupCode } });
  await act(async () => void fireEvent.submit(field.form!));
  await act(async () => void fireEvent.submit(field.form!));
  expect(sent.spy).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Next" }).getAttribute("aria-busy")).toBe("true");
  await sent.pass();
  await screen.findByLabelText("User name");
});

test("Finish sends the setup once, however often it is pressed, and says when it failed", async () => {
  dev!.setup("open");
  render(<MemoryRouter initialEntries={["/"]}><App /></MemoryRouter>);
  const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
  fireEvent.change(await screen.findByLabelText("User name"), { target: { value: "admin" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long enough" } });
  await press("Next");
  await press("Skip");
  // Without Minecraft's terms it stays on this step, at the box.
  await press("Next");
  const terms = screen.getByRole("checkbox", { name: "Minecraft's terms (EULA) I accept them" });
  screen.getByText("The server may only run once you accept them", { selector: ".beyField__error span" });
  expect([document.activeElement, terms.getAttribute("aria-invalid")]).toEqual([terms, "true"]);
  const link = screen.getByRole("link", { name: /Read the terms/ });
  expect([link.getAttribute("href"), link.getAttribute("target"), link.getAttribute("rel")]).toEqual(["https://aka.ms/MinecraftEULA", "_blank", "noopener noreferrer"]);
  fireEvent.click(terms);
  await press("Next");
  fireEvent.click(screen.getByRole("radio", { name: /Not yet/ }));
  screen.getByText("ssh -L 8080:127.0.0.1:8080 specula.example.org");
  const finish = hold("finishSetup");
  await press("Finish setup");
  await press("Finish setup");
  expect(finish.spy).toHaveBeenCalledOnce();
  expect(finish.spy).toHaveBeenCalledWith(expect.objectContaining({ eula: true }));
  expect(screen.getByRole("button", { name: "Finish setup" }).getAttribute("aria-busy")).toBe("true");
  await finish.fail();
  await screen.findAllByText("Could not save the setup. Try again.");
  expect(screen.getByRole("button", { name: "Finish setup" }).getAttribute("aria-busy")).not.toBe("true");
});

test("the dev tools open the setup before and after its code", async () => {
  dev!.setup("wait");
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Dev tools" }));
  fireEvent.click(await screen.findByRole("tab", { name: "Pages" }));
  fireEvent.click(screen.getByRole("button", { name: "Code accepted" }));
  await screen.findByLabelText("User name");
  fireEvent.click(screen.getByRole("button", { name: "Asks for the code" }));
  await screen.findByRole("textbox", { name: "Setup code" });
  expect(screen.queryByRole("timer")).toBeNull();
});

test("the bot is made private before its token is pasted", async () => {
  dev!.setup("open");
  render(<MemoryRouter initialEntries={["/"]}><App /></MemoryRouter>);
  fireEvent.change(await screen.findByLabelText("User name"), { target: { value: "admin" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "long enough" } });
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Next" })));
  const first = await screen.findByText("Under Installation, set Install Link to None and save.");
  const second = screen.getByText("Under Bot, switch Public Bot off and save.");
  const inOrder = [screen.getByRole("link", { name: /^Discord Developer Portal/ }), first, second, screen.getByLabelText("Bot token")];
  for (const [i, one] of inOrder.slice(1).entries()) expect(inOrder[i].compareDocumentPosition(one) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
