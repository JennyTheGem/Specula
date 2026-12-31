import { act, cleanup, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { attempt } from "./actions";
import App from "./App";
import { api, dev, NotBuiltError } from "./api";
import { toast } from "./components/beyond/primitives/toast";
import { getToasts } from "./components/beyond/primitives/toast/toastQueue";
import i18n from "./i18n";
import { useStore } from "./store";

const KEY = "specula-sample-session";
const YET = "This version of Specula cannot do that yet.";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem(KEY, "owner");
  dev!.reset();
  toast.clear();
  useStore.setState({ session: null, servers: [], real: [], loaded: false, lost: false, ended: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (path: string) => render(<RouterProvider router={createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] })} useTransitions={false} />);

test("what this version cannot do yet is said once, without a button to try again, and is not asked for again", async () => {
  await attempt(() => Promise.reject(new NotBuiltError()), { failed: "It failed", again: () => {} });
  expect(getToasts()).toMatchObject([{ message: YET }]);
  expect(getToasts()[0]).not.toHaveProperty("actionLabel", expect.anything());
  toast.clear();
  const player = vi.spyOn(api, "player").mockRejectedValue(new NotBuiltError());
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  open("/servers/survival/players/Mossfox");
  await screen.findByText(YET);
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  vi.useRealTimers();
  expect(player).toHaveBeenCalledOnce();
  cleanup();
  vi.spyOn(api, "settings").mockRejectedValue(new NotBuiltError());
  vi.spyOn(api, "discord").mockRejectedValue(new NotBuiltError());
  for (const path of ["settings", "discord"]) {
    open(`/servers/survival/${path}`);
    await screen.findByText(YET);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    cleanup();
  }
});
