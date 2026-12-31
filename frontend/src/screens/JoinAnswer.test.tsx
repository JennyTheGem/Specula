import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import { api, dev, type JoinAnswer } from "../api";
import i18n from "../i18n";
import { useStore } from "../store";

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
  localStorage.clear();
  dev!.reset();
  useStore.setState({ session: null, servers: [], loaded: false });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(...paths: string[]) {
  const router = createMemoryRouter([{ path: "*", element: <App /> }], { initialEntries: paths });
  render(<RouterProvider router={router} useTransitions={false} />);
  return router;
}
const title = (name: string) => screen.findByRole("heading", { name }, { timeout: 3000 });
const survival = () => dev!.servers()[0];
/** As if the 15 seconds were over. */
const later = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));

test("sending leads to an address of its own that follows the request, and back never leads to the form", async () => {
  const router = open("/status/survival", `/join/${dev!.link("asks", "survival")}`);
  const field = await screen.findByLabelText<HTMLInputElement>("Minecraft name");
  fireEvent.change(field, { target: { value: "Waldkauz" } });
  fireEvent.submit(field.form!);
  const heading = await title("Request sent");
  expect(router.state.location.pathname).toMatch(/^\/join\/answer\/[0-9a-f]{32}$/);
  expect(JSON.stringify(router.state.location.state)).not.toMatch(/example\.org|[0-9a-f]{32}/);
  await waitFor(() => expect(document.activeElement).toBe(heading));
  screen.getByText("Waldkauz");
  screen.getByText("Keep this page open or save its address. The answer only shows up here.");
  expect(document.body.textContent).not.toContain("survival.example.org");

  // A click beside it took the focus away: the change does not bring it back.
  act(() => heading.blur());
  const said = document.querySelector("main [role=status]")!;
  localStorage.setItem("specula-sample-session", "jonas");
  await act(() => api.answerRequest("survival", survival().requests[0].id, true));
  await later();
  await title("You are on the whitelist");
  expect([document.querySelector("main [role=status]")!, said.textContent, document.activeElement]).toEqual([said, "You are on the whitelist", document.body]);
  screen.getByText("survival.example.org");

  await act(async () => void router.navigate(-1));
  expect(router.state.location.pathname).toBe("/status/survival");
});

test("declined has no address and no reason, over names no server, whoever is signed in", async () => {
  // lotte still has the password an admin gave her.
  for (const who of ["", "admin", "lotte"]) {
    localStorage.setItem("specula-sample-session", who);
    open(`/join/answer/${dev!.answerPage("declined", "survival")}`);
    await title("Not this time");
    screen.getByText("The team of Survival did not accept your request.");
    expect(document.body.textContent).not.toMatch(/example\.org|ban/i);
    cleanup();
    open(`/join/answer/${dev!.answerPage("over", "survival")}`);
    await title("There is no answer here");
    // The title is set a moment after the heading is there.
    await vi.waitFor(() => expect(document.title).toBe("There is no answer here - Specula"));
    expect(document.body.textContent).not.toContain("Survival");
    cleanup();
  }
});

test("in maintenance it says when, and a copy button that leaves gives its focus to the title", async () => {
  open(`/join/answer/${dev!.answerPage("accepted", "survival")}`);
  await title("You are on the whitelist");
  screen.getByText("Add this address in Minecraft under Multiplayer:");
  act(() => dev!.triggers.maintenance.run(survival()));
  await later();
  await screen.findByText("The server is under maintenance right now. Once that is over, you can join at this address:");
  screen.getByText("survival.example.org").closest("button")!.focus();
  localStorage.setItem("specula-sample-session", "mira");
  await act(() => api.disallow("survival", screen.getByText(/^Waldkauz/).textContent!));
  await later();
  const gone = await title("There is no answer here");
  await waitFor(() => expect(document.activeElement).toBe(gone));
  expect(document.body.textContent).not.toMatch(/survival|Waldkauz/i);
});

test("loading, failed with a way to try again, and an old answer that says how old it is", async () => {
  const waiting: JoinAnswer = { status: "waiting", server: "Survival", accent: null, icon: null, look: { background: null, form: "center" }, player: "Waldkauz", sent: { en: "We read this in {server} on Sundays.", de: "Danke {name}" } };
  const ask = vi.spyOn(api, "joinAnswer").mockRejectedValueOnce(new Error("no")).mockResolvedValueOnce(waiting).mockRejectedValueOnce(new Error("no"));
  open("/join/answer/x");
  screen.getByText("Looking up your answer");
  await title("Your request");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await title("Request sent");
  screen.getByText("We read this in Survival on Sundays.");
  screen.getByText("Keep this page open or save its address. The answer only shows up here.");
  await later();
  await screen.findByText(/^Specula cannot be reached\. This is how it was at/);
  await title("Request sent");
  expect(ask).toHaveBeenCalledTimes(3);
  // A text that wants the Discord name gives way.
  await act(async () => void (await i18n.changeLanguage("de")));
  screen.getByText("Das Team von Survival schaut sich deine Anfrage an.");
});
