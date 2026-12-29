import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, dev } from "../api";
import i18n from "../i18n";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  dev!.reset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Keeps every call of one function waiting until the test lets it through or fails it. */
function hold(name: "invite" | "requestJoin") {
  const real = api[name] as (...args: unknown[]) => Promise<unknown>;
  const calls: { pass: () => void; fail: () => void }[] = [];
  const spy = vi.spyOn(api, name).mockImplementation(((...args: unknown[]) => new Promise((resolve, reject) => calls.push({ pass: () => resolve(real(...args)), fail: () => reject(new Error("no")) }))) as never);
  // The sample takes its time, so the answer is waited for.
  return {
    spy,
    pass: (i = 0) => act(async () => calls[i].pass()),
    fail: (i = 0) => act(async () => calls[i].fail()),
  };
}
const open = () => render(<MemoryRouter initialEntries={[`/join/${dev!.invite("fresh", "survival")}`]}><App /></MemoryRouter>);
const button = (name: string) => screen.getByRole("button", { name });

test("the link has a spinner, a failed look that tries again, and then the form", async () => {
  const invite = hold("invite");
  open();
  screen.getByText("Checking your link");
  await invite.fail();
  screen.getByRole("heading", { name: "Join a server" });
  fireEvent.click(button("Try again"));
  expect(button("Try again").getAttribute("aria-busy")).toBe("true");
  await invite.pass(1);
  await screen.findByRole("heading", { name: "Join Survival" });
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("a banned name is refused at its field without a reason, and the same link takes another name", async () => {
  open();
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  fireEvent.change(field, { target: { value: "xx_griefer_xx" } });
  fireEvent.submit(field.form!);
  const said = await screen.findByText("You cannot ask to join this server with this name", undefined, { timeout: 3000 });
  expect(field.getAttribute("aria-describedby")).toContain(said.closest("[id]")!.id);
  expect([document.activeElement, field.getAttribute("aria-invalid")]).toEqual([field, "true"]);
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  expect(field.getAttribute("aria-invalid")).not.toBe("true");
  fireEvent.submit(field.form!);
  await screen.findByRole("heading", { name: "Request sent" }, { timeout: 3000 });
});

test("the request goes once, keeps what was typed when it fails, and says sent only with the answer", async () => {
  open();
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  const send = hold("requestJoin");
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  fireEvent.submit(field.form!);
  fireEvent.submit(field.form!);
  expect(send.spy).toHaveBeenCalledOnce();
  expect(button("Send request").getAttribute("aria-busy")).toBe("true");
  expect(screen.queryByRole("heading", { name: "Request sent" })).toBeNull();
  await send.fail();
  screen.getByText("Could not reach Specula. Try again.");
  expect([field.value, button("Send request").getAttribute("aria-busy")]).toEqual(["Waldkauz", null]);
  fireEvent.submit(field.form!);
  await send.pass(1);
  await screen.findByRole("heading", { name: "Request sent" }, { timeout: 3000 });
});
