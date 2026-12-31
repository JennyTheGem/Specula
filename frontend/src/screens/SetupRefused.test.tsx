import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, ApiError, dev, sampleSetupCode } from "../api";
import i18n from "../i18n";
import { useStore } from "../store";

const KEY = "specula-sample-session";
const BUSY = "Specula is busy right now. Try again in a moment.";
const COMMON = /^Many people use this password/;

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem(KEY, "owner");
  dev!.reset();
  useStore.setState({ session: null, servers: [], real: [], loaded: false, lost: false, ended: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (path: string) => render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const heard = (button: HTMLElement) => [button.getAttribute("aria-disabled"), button.getAttribute("aria-busy")];

async function toTheEnd(password: string) {
  dev!.setup("open");
  open("/setup");
  await screen.findByLabelText("User name");
  type("User name", "nora");
  type("Password", password);
  await press("Next");
  await press("Skip");
  fireEvent.click(screen.getByRole("checkbox"));
  type("Name", "My world");
  await press("Next");
}

test("the setup goes back to the account when its password is refused, with everything still typed", async () => {
  await toTheEnd("password123");
  await press("Finish setup");
  await screen.findByText(COMMON);
  const password = screen.getByLabelText("Password");
  expect(document.activeElement).toBe(password);
  expect(screen.getByLabelText("User name")).toHaveProperty("value", "nora");
  // The same one again leads nowhere.
  await press("Next");
  expect(screen.queryByRole("button", { name: "Skip" })).toBeNull();
  type("Password", "long enough");
  expect(screen.getByLabelText("Password").getAttribute("aria-invalid")).toBeNull();
  await press("Next");
  await press("Skip");
  expect(screen.getByLabelText("Name")).toHaveProperty("value", "My world");
  expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("true");
  await press("Next");
  await press("Finish setup");
  await vi.waitFor(() => expect(useStore.getState().session).toMatchObject({ status: "signedIn", account: { name: "nora" } }));
});

test("the setup goes back to the code when that does not count any more, with everything still typed", async () => {
  await toTheEnd("long enough");
  dev!.setup("code");
  await press("Finish setup");
  const field = await screen.findByRole("textbox", { name: "Setup code" });
  screen.getByText(/^Your setup code no longer counts/);
  fireEvent.change(field, { target: { value: sampleSetupCode } });
  await press("Next");
  expect(await screen.findByLabelText("User name")).toHaveProperty("value", "nora");
  expect(screen.getByLabelText("Password")).toHaveProperty("value", "long enough");
  await press("Next");
  await press("Skip");
  expect(screen.getByLabelText("Name")).toHaveProperty("value", "My world");
});

test("the setup says when Specula cannot be reached or is busy, and stays where it is", async () => {
  await toTheEnd("long enough");
  const finish = vi.spyOn(api, "finishSetup");
  for (const [code, text] of [["unreachable", "Could not reach Specula. Try again."], ["busy", BUSY], ["wait", BUSY], ["failed", "Could not save the setup. Try again."]] as const) {
    finish.mockRejectedValueOnce(new ApiError(code));
    await press("Finish setup");
    await screen.findByText(text);
    await vi.waitFor(() => expect(heard(screen.getByRole("button", { name: "Finish setup" }))[1]).toBeNull());
  }
});
