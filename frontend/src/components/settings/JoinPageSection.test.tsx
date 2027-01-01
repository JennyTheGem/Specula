import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, type JoinPage, type Media } from "../../api";
import { DEFAULT_JOIN_PAGE } from "../../api/joinPage";
import i18n from "../../i18n";
import JoinPageSection from "./JoinPageSection";

const seen = vi.fn<(page: JoinPage) => void>();
const value = () => seen.mock.lastCall![0];
function Host({ onUpload, whitelist = true, first = DEFAULT_JOIN_PAGE }: { onUpload: () => Promise<Media>; whitelist?: boolean; first?: JoinPage }) {
  const [page, setPage] = useState(first);
  const change = (patch: Partial<JoinPage>) => {
    seen({ ...page, ...patch });
    setPage({ ...page, ...patch });
  };
  vi.spyOn(api, "uploadBackground").mockImplementation(onUpload);
  return <JoinPageSection values={page} onChange={change} server={{ id: "survival", name: "Survival", accent: null, icon: null }} whitelist={whitelist} />;
}
const sky: Media = { url: "blob:1", kind: "image", name: "sky.png" };
const pick = (box: HTMLElement) => fireEvent.change(box.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "sky.png", { type: "image/png" })] } });

beforeEach(async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  await i18n.changeLanguage("en");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a text typed while a file uploads is kept", async () => {
  let done = (_: Media) => {};
  const { container } = render(<Host onUpload={() => new Promise((resolve) => (done = resolve))} />);
  pick(container);
  fireEvent.change(screen.getByLabelText("Heading"), { target: { value: "Hi" } });
  await act(async () => done(sky));
  expect(value().look.background).toEqual(sky);
  expect(value().texts.en.heading).toBe("Hi");
});

test("removing the background keeps the focus on the page, a failed upload says so", async () => {
  const onUpload = vi.fn<() => Promise<Media>>().mockResolvedValueOnce(sky).mockRejectedValueOnce(new Error("no"));
  const { container } = render(<Host onUpload={onUpload} />);
  await act(async () => pick(container));
  const button = screen.getByRole("button", { name: "Remove sky.png" });
  button.focus();
  fireEvent.click(button);
  expect(value().look.background).toBeNull();
  expect(document.activeElement?.textContent).toBe("Choose a file");
  await act(async () => pick(container));
  await screen.findByText("This file did not work. Try another one.");
});

test("a file the browser cannot show says so", async () => {
  const { container } = render(<Host onUpload={() => Promise.resolve(sky)} />);
  await act(async () => pick(container));
  fireEvent.error(container.querySelector(".pageFile > img")!);
  screen.getByText("Your browser cannot show this file. Try another one.");
});

test("the preview shows the picked language, empty texts as Specula's own, and leaves the page's language alone", async () => {
  const { container } = render(<Host onUpload={() => Promise.resolve(sky)} />);
  const preview = within(container.querySelector<HTMLElement>(".joinPreview__page")!);
  fireEvent.change(screen.getByLabelText("Heading"), { target: { value: "Hi {name} on {server} {{discord}} <b>" } });
  preview.getByRole("heading", { name: "Hi wanda.w on Survival {{discord}} <b>", hidden: true });
  fireEvent.click(screen.getByRole("radio", { name: "Deutsch" }));
  preview.getByRole("heading", { name: "Survival beitreten", hidden: true });
  expect(i18n.resolvedLanguage).toBe("en");
  expect(document.documentElement.lang).toBe("en");

  fireEvent.click(screen.getByRole("radio", { name: "Off" }));
  expect(preview.queryByText("Sollen wir noch etwas wissen?")).toBeNull();
});

test("with links as the only way in the preview shows them, a text for Discord names gives way", () => {
  const { container } = render(<Host whitelist={false} onUpload={() => Promise.resolve(sky)} />);
  const preview = within(container.querySelector<HTMLElement>(".joinPreview__page")!);
  fireEvent.change(screen.getByLabelText("Text below it"), { target: { value: "Hi {name}" } });
  fireEvent.change(screen.getByLabelText("After sending"), { target: { value: "Thanks from {server}" } });
  preview.getByText("Who are you in Minecraft?");
  preview.getByText("Someone from the team answers your request.");
  expect(preview.queryByRole("timer", { hidden: true })).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "Sent" }));
  preview.getByText("Thanks from Survival");
  preview.getByText("Keep this page open or save its address. The answer only shows up here.");
  fireEvent.click(screen.getByRole("switch", { name: "Invite links" }));
  expect(value().links).toBe(false);
  preview.getByText("Thanks from Survival");
  expect(preview.queryByText(/Keep this page open/)).toBeNull();
});

test("nothing in the preview can be used", () => {
  const { container } = render(<Host onUpload={() => Promise.resolve(sky)} />);
  expect(container.querySelector(".joinPreview__page")!.hasAttribute("inert")).toBe(true);
  expect(container.querySelector("[data-dev-tools]")).toBeNull();
  // It sits in the form of the settings.
  expect(container.querySelector("form, [type=submit]")).toBeNull();
});

test("a file that arrives after the section closed changes nothing", async () => {
  let done = (_: Media) => {};
  seen.mockClear();
  const { container, unmount } = render(<Host onUpload={() => new Promise((resolve) => (done = resolve))} />);
  pick(container);
  unmount();
  await act(async () => done(sky));
  expect(seen).not.toHaveBeenCalled();
});

test("the note is off, optional or required: the hint, the question and the preview follow", () => {
  const { container } = render(<Host onUpload={() => Promise.resolve(sky)} />);
  const preview = within(container.querySelector<HTMLElement>(".joinPreview__page")!);
  const both = "Applies to /whitelist in Discord. New invite links start with it.";
  for (const [name, note, hint, onPage] of [
    ["Required", "required", "Players have to write a note.", "Required, for example who told you about us"],
    ["Optional", "optional", "Players can write a note or leave it empty.", "Optional, for example who told you about us"],
  ]) {
    fireEvent.click(screen.getByRole("radio", { name }));
    expect(value().note).toBe(note);
    screen.getByText(`${hint} ${both}`);
    screen.getByLabelText("Question");
    preview.getByText(onPage);
  }
  fireEvent.click(screen.getByRole("radio", { name: "Off" }));
  expect(value().note).toBe("off");
  screen.getByText(`Players only send their name. ${both}`);
  expect([screen.queryByLabelText("Question"), preview.queryByText("Anything we should know?")]).toEqual([null, null]);
});

test("the wait after a decline is only there while /whitelist is on", () => {
  const field = () => screen.queryByRole("spinbutton", { name: "Wait after a decline" });
  render(<Host onUpload={() => Promise.resolve(sky)} />);
  expect(field()).not.toBeNull();
  cleanup();
  render(<Host whitelist={false} onUpload={() => Promise.resolve(sky)} />);
  expect(field()).toBeNull();
});

test("the wait never goes away under the focus: not when a wrong one is corrected, not when /whitelist goes off elsewhere", () => {
  const field = () => screen.queryByRole<HTMLInputElement>("spinbutton", { name: "Wait after a decline" });
  const upload = () => Promise.resolve(sky);
  render(<Host whitelist={false} first={{ ...DEFAULT_JOIN_PAGE, waitHours: 169 }} onUpload={upload} />);
  act(() => field()!.focus());
  fireEvent.change(field()!, { target: { value: "24" } });
  fireEvent.keyDown(field()!, { key: "Enter" });
  expect([value().waitHours, field() !== null, document.activeElement === field()]).toEqual([24, true, true]);
  cleanup();
  // The minus button takes no focus.
  render(<Host whitelist={false} first={{ ...DEFAULT_JOIN_PAGE, waitHours: 169 }} onUpload={upload} />);
  fireEvent.pointerDown(screen.getByRole("button", { name: "Wait after a decline: less" }), { button: 0 });
  expect([value().waitHours, field() !== null]).toEqual([168, true]);
  cleanup();
  const { rerender } = render(<Host onUpload={upload} />);
  act(() => field()!.focus());
  rerender(<Host whitelist={false} onUpload={upload} />);
  expect([field() !== null, document.activeElement === field()]).toEqual([true, true]);
});
