import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const KEY = "specula-dev-real";
const ACCOUNT = { id: "1", name: "nora", admin: true, servers: {}, ownPassword: true };

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("EventSource", class { close() {} addEventListener() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** The app as it is after a reload, with this answer from the backend for the session. */
async function start(session: unknown) {
  const fetched = vi.fn(async (_address: string) => new Response(JSON.stringify(session), { headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetched);
  const { default: i18n } = await import("../i18n");
  await i18n.changeLanguage("en");
  const { default: App } = await import("../App");
  (await import("./open")).showDev(false);
  render(<MemoryRouter initialEntries={["/"]}><App /></MemoryRouter>);
  return { fetched, api: await import("../api") };
}
const tools = async () => fireEvent.click(await screen.findByRole("button", { name: "Dev tools" }));
const real = () => screen.findByRole("switch", { name: "Real backend" });

test("it starts on sample data, the switch comes first and is kept in this browser", async () => {
  const { fetched, api } = await start(null);
  await tools();
  const button = await real();
  expect(button.getAttribute("aria-checked")).toBe("false");
  const controls = [...document.querySelector(".devPanel__scroll")!.querySelectorAll("button, input")];
  expect(controls.indexOf(button)).toBe(0);
  expect(api.isSample).toBe(true);
  expect(fetched).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(localStorage.getItem(KEY)).toBe("1");
});

test("with the real backend only the switch is left, before the sign in too, and it leads back", async () => {
  localStorage.setItem(KEY, "1");
  const { fetched, api } = await start({ status: "signedOut" });
  await screen.findByRole("button", { name: "Sign in" });
  expect(fetched.mock.calls[0][0]).toBe("/api/session");
  await tools();
  const button = await real();
  expect(button.getAttribute("aria-checked")).toBe("true");
  expect(document.querySelectorAll(".devPanel__scroll button, .devPanel__scroll input:not([aria-hidden])")).toHaveLength(1);
  expect(screen.queryByRole("tab")).toBeNull();
  expect([api.dev, api.isSample, api.sampleSetupCode]).toEqual([null, false, null]);
  fireEvent.click(button);
  expect(localStorage.getItem(KEY)).toBeNull();
});

test("nothing says sample data beside the real one", async () => {
  localStorage.setItem(KEY, "1");
  await start({ status: "signedIn", account: ACCOUNT, version: "1.0.0" });
  await screen.findByRole("navigation");
  expect(screen.queryByText("Sample data")).toBeNull();
});

test("a build takes the real backend, whatever this browser kept", async () => {
  vi.stubEnv("DEV", false);
  const { fetched, api } = await start({ status: "signedOut" });
  await screen.findByRole("button", { name: "Sign in" });
  expect(fetched).toHaveBeenCalled();
  expect([api.dev, api.isSample, api.sampleSetupCode]).toEqual([null, false, null]);
  expect(screen.queryByRole("button", { name: "Dev tools" })).toBeNull();
});

test("a build with the sample data keeps to it and says so, without the dev tools", async () => {
  localStorage.setItem(KEY, "1");
  localStorage.setItem("specula-sample-session", "owner");
  vi.stubEnv("DEV", false);
  vi.stubEnv("MODE", "sample");
  const { fetched, api } = await start({ status: "signedOut" });
  await screen.findByText("Sample data");
  expect(fetched).not.toHaveBeenCalled();
  expect([api.isSample, typeof api.sampleSetupCode]).toEqual([true, "string"]);
  expect(screen.queryByRole("button", { name: "Dev tools" })).toBeNull();
});
