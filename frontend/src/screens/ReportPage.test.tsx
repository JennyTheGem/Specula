import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  localStorage.setItem("specula-sample-session", "");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = (id = "survival") => render(<MemoryRouter initialEntries={[`/report/${id}`]}><App /></MemoryRouter>);
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const send = () => fireEvent.submit(field("What happened?").form!);
const fill = (text = "Took <b>my</b> boat\nhttps://example.org") => {
  type("Your Minecraft name", "Waldkauz");
  type("Who is it about?", "TinkerTom");
  type("What happened?", text);
};
const values = () => ["Your Minecraft name", "Who is it about?", "What happened?"].map((label) => field(label).value);
const newest = () => dev!.servers()[0].reports![0];

test("off, unknown, removed and switched off before sending look exactly the same", async () => {
  const seen: (string | null)[] = [];
  const look = async (container: HTMLElement) => {
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("There is no page here"), 3000);
    seen.push(container.innerHTML.replace(/_r_\w+_/g, ""), document.title);
    cleanup();
  };
  for (const id of ["survival", "no-such-server"]) await look(show(id).container);
  dev!.publicPage("reportPage", "survival");
  const { container } = show();
  await screen.findByRole("heading", { name: "Report a player on Survival" });
  fill();
  dev!.publicPage("reportPageOff", "survival");
  send();
  await look(container);
  expect(dev!.servers()[0].reports).toHaveLength(2);
  dev!.publicPage("reportPage", "survival");
  dev!.removeServers();
  await look(show().container);
  expect(seen).toHaveLength(8);
  for (let i = 2; i < 8; i += 2) expect(seen.slice(i, i + 2)).toEqual(seen.slice(0, 2));
});

test("mistakes stand under their fields, the first one gets the focus, and nothing is sent", async () => {
  dev!.publicPage("reportPage", "survival");
  const report = vi.spyOn(api, "report");
  show();
  await screen.findByRole("heading", { name: "Report a player on Survival" });
  expect(document.activeElement).toBe(field("Your Minecraft name"));
  type("Your Minecraft name", "Waldkauz");
  type("Who is it about?", "Tinker Tom");
  type("What happened?", "  \n ");
  send();
  const wrong = field("Who is it about?");
  expect(document.activeElement).toBe(wrong);
  expect(document.getElementById(wrong.getAttribute("aria-describedby")!.split(" ").at(-1)!)?.textContent).toBe("3 to 16 letters, numbers or _");
  screen.getByText("Write what happened");
  expect(field("Your Minecraft name").getAttribute("aria-invalid")).toBeNull();
  type("Who is it about?", "TinkerTom");
  send();
  expect(document.activeElement).toBe(field("What happened?"));
  expect(report).not.toHaveBeenCalled();
});

test("a failed answer and a full list keep what was typed, and sending offers another one", async () => {
  // Newer browsers answer with a promise, which React would take for a cleanup.
  const scroll = vi.fn(() => Promise.resolve());
  Element.prototype.scrollIntoView = scroll as never;
  dev!.publicPage("reportPage", "survival");
  show();
  await screen.findByRole("heading", { name: "Report a player on Survival" });
  fill();
  const typed = values();
  const answer = vi.spyOn(api, "report").mockRejectedValueOnce(new Error("no")).mockResolvedValueOnce("later");
  send();
  await screen.findByText("Could not reach Specula. Try again.");
  expect(values()).toEqual(typed);
  send();
  await screen.findByText("No more reports can be sent right now. Try again later.");
  expect(screen.queryByText("Could not reach Specula. Try again.")).toBeNull();
  expect(values()).toEqual(typed);
  // The button, or the note above it pushes it below the edge of a phone.
  expect((scroll.mock.contexts.at(-1) as unknown as HTMLElement).textContent).toBe("Send report");
  send();
  send();
  const heading = await screen.findByRole("heading", { name: "Report sent" }, { timeout: 3000 });
  expect(answer).toHaveBeenCalledTimes(3);
  // The focus follows the title by one effect.
  await vi.waitFor(() => expect(document.activeElement).toBe(heading));
  expect(newest()).toMatchObject({ from: "page", by: "Waldkauz", player: "TinkerTom", text: "Took <b>my</b> boat\nhttps://example.org" });
  fireEvent.click(screen.getByRole("button", { name: "Write another report" }));
  expect(values()).toEqual(["Waldkauz", "", ""]);
  expect(document.activeElement).toBe(field("Who is it about?"));
  expect(scroll).toHaveBeenCalledTimes(2);
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

test("a late answer does not scroll someone away from the field they went back to", async () => {
  const scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
  dev!.publicPage("reportPage", "survival");
  show();
  await screen.findByRole("heading", { name: "Report a player on Survival" });
  fill();
  vi.spyOn(api, "report").mockResolvedValue("later");
  // Counted the moment the note is there: a scroll that came later would slip past both checks.
  const scrolledWithNote = async () => {
    let count = -1;
    await waitFor(() => {
      screen.getByText("No more reports can be sent right now. Try again later.");
      count = scroll.mock.calls.length;
    });
    return count;
  };
  send();
  field("What happened?").focus();
  expect(await scrolledWithNote()).toBe(0);
  send();
  // Sent from there with the focus still in it.
  expect(await scrolledWithNote()).toBe(1);
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

test("line breaks cannot push the rest of the team's page away", async () => {
  dev!.publicPage("reportPage", "survival");
  show();
  await screen.findByRole("heading", { name: "Report a player on Survival" });
  fill(`First\n\nSecond\n${" \n".repeat(200)}${"x\n".repeat(30)}`);
  send();
  await screen.findByRole("heading", { name: "Report sent" }, { timeout: 3000 });
  expect(newest().text).toBe(["First", "", "Second", "", ...Array(15).fill("x"), Array(15).fill("x").join(" ")].join("\n"));
});

test("while it loads and when it does not, the page says so and tries again", async () => {
  dev!.publicPage("reportPage", "survival");
  let fail = () => {};
  vi.spyOn(api, "reportPage").mockImplementationOnce(() => new Promise((_, reject) => (fail = () => reject(new Error("no")))));
  show();
  screen.getByRole("status", { name: "Loading the form" });
  await act(async () => fail());
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  await screen.findByRole("heading", { name: "Report a player on Survival" });
});
