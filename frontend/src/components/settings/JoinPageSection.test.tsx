import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, type JoinPage, type Media } from "../../api";
import { DEFAULT_JOIN_PAGE } from "../../api/joinPage";
import i18n from "../../i18n";
import JoinPageSection from "./JoinPageSection";

const seen = vi.fn<(page: JoinPage) => void>();
const value = () => seen.mock.lastCall![0];
function Host({ onUpload }: { onUpload: () => Promise<Media> }) {
  const [page, setPage] = useState(DEFAULT_JOIN_PAGE);
  const change = (patch: Partial<JoinPage>) => {
    seen({ ...page, ...patch });
    setPage({ ...page, ...patch });
  };
  vi.spyOn(api, "uploadBackground").mockImplementation(onUpload);
  return <JoinPageSection values={page} onChange={change} server={{ id: "survival", name: "Survival", accent: null }} />;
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

  fireEvent.click(screen.getByRole("switch"));
  expect(preview.queryByText("Sollen wir noch etwas wissen?")).toBeNull();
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
