import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "../api";
import App from "../App";
import i18n from "../i18n";
import { DAILY_BACKUP, MAX_JOBS, type Job } from "../schedule";
import { applyEvent, useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.setItem("specula-sample-session", "admin");
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const go = (path: string) => {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: [path] });
  render(<RouterProvider router={router} useTransitions={false} />);
  return router;
};
const press = (name: string, from = screen as Pick<typeof screen, "getByRole">) => fireEvent.click(from.getByRole("button", { name }));
const rows = () => screen.getAllByRole("listitem").filter((row) => row.classList.contains("job")).map((row) => within(row));
const sentences = () => rows().map((row) => row.getByRole("heading").textContent);
const saved = () => vi.waitFor(() => expect(screen.queryByRole("button", { name: "Save" })).toBeNull(), { timeout: 3000 });

test("a job is added, changed, switched off, saved and removed, and focus stays near", async () => {
  const save = vi.spyOn(api, "saveSettings");
  go("/servers/modded/settings/schedule");
  await screen.findByText("Nothing planned yet", undefined, { timeout: 5000 });
  press("Add a job");
  expect(sentences()).toEqual(["Backup, every day, 04:00"]);
  expect(document.activeElement?.textContent).toBe("Backup");
  const [row] = rows();
  expect(row.getByText("Europe/Berlin")).toBeTruthy();
  fireEvent.click(row.getByRole("radio", { name: "Restart" }));
  for (const day of ["Saturday", "Sunday"]) press(day, row);
  fireEvent.click(row.getByRole("switch", { name: "Restart, Mon to Fri, 04:00" }));
  // Drawn on every chosen day, not only on the last one.
  expect(row.getByRole("group", { name: "Days" }).querySelectorAll(".beyBtn--active:not(.beyBtn--pilled)").length).toBe(5);
  press("Save");
  await saved();
  expect(save.mock.calls[0][1].schedule?.jobs).toMatchObject([{ action: "restart", days: [1, 2, 3, 4, 5], time: "04:00", on: false, wait: 900 }]);

  press("Remove", rows()[0]);
  expect(document.activeElement?.textContent).toBe("Add a job");
  press("Save");
  await saved();
});

test("no day is said at the field, is not saved, and opens the row that has it", async () => {
  const save = vi.spyOn(api, "saveSettings");
  go("/servers/creative/settings/schedule");
  await screen.findByText("Backup, Wed, Sun, 04:00", undefined, { timeout: 5000 });
  const row = rows()[0];
  expect(row.getByText("Players are not told")).toBeTruthy();
  press("Edit", row);
  for (const day of ["Wednesday", "Sunday"]) press(day, row);
  expect(row.getByRole("group", { name: "Days" }).getAttribute("aria-describedby")).toBeTruthy();
  expect(row.getByText("Pick at least one day")).toBeTruthy();
  press("Edit", row);
  expect(row.queryByRole("group", { name: "Days" })).toBeNull();
  expect(row.getByText("Pick at least one day")).toBeTruthy();
  press("Save");
  await vi.waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toBe("Monday"));
  expect(save).not.toHaveBeenCalled();
  press("Monday", row);
  expect(sentences()).toEqual(["Backup, Mon, 04:00"]);
  // Fixing it does not close the fields under the finger.
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Monday");
  press("Discard");
  expect(sentences()).toEqual(["Backup, Wed, Sun, 04:00"]);
});

test("a skipped job says so, 20 are the most", async () => {
  const jobs: Job[] = Array.from({ length: MAX_JOBS }, (_, i) => ({ id: `${i}`, ...DAILY_BACKUP }));
  const settings = await (async () => {
    go("/servers/survival/settings/schedule");
    await screen.findByText(/^Last run skipped, .+ 12:00: another countdown was running$/, undefined, { timeout: 5000 });
    return api.settings("survival");
  })();
  vi.spyOn(api, "settings").mockResolvedValue({ ...settings, schedule: { jobs, skipped: [] } });
  act(() => applyEvent({ type: "settings", serverId: "survival" }));
  await screen.findByText(/20 jobs are the most/);
  expect(screen.getByRole("button", { name: "Add a job" }).getAttribute("aria-disabled")).toBe("true");
});

test("the dashboard shows an admin the next job and leads to it, others see nothing of it", async () => {
  const router = go("/servers/survival");
  expect((await screen.findByText("Next backup", undefined, { timeout: 5000 })).tagName).toBe("DT");
  const link = screen.getByRole("link", { name: /^tomorrow 04:00/ });
  await act(() => i18n.changeLanguage("de"));
  expect(screen.getByText("Nächstes Backup")).toBeTruthy();
  expect(link.textContent).toMatch(/^morgen 04:00/);
  fireEvent.click(link);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/servers/survival/settings/schedule"));
  cleanup();

  localStorage.setItem("specula-sample-session", "mira");
  await act(() => i18n.changeLanguage("en"));
  useStore.setState({ session: null, servers: [], loaded: false });
  go("/servers/survival");
  await screen.findByText("Address", undefined, { timeout: 5000 });
  expect(screen.queryByText(/^Next/)).toBeNull();
});
