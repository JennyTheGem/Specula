import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, type Media, type StatusPage } from "../../api";
import { DEFAULT_STATUS_PAGE } from "../../api/statusPage";
import i18n from "../../i18n";
import StatusPageSection from "./StatusPageSection";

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

const media: Media = { url: "blob:1", kind: "image", name: "castle.png" };
const seen = vi.fn<(page: StatusPage) => void>();
const value = () => seen.mock.lastCall![0];

function Page({ saved = DEFAULT_STATUS_PAGE }: { saved?: StatusPage }) {
  const [page, setPage] = useState(saved);
  const change = (patch: Partial<StatusPage>) => {
    seen({ ...page, ...patch });
    setPage({ ...page, ...patch });
  };
  return (
    <MemoryRouter>
      <StatusPageSection whitelist server={{ id: "survival", name: "Survival" }} saved={saved} values={page} errors={{}} onChange={change} />
    </MemoryRouter>
  );
}

test("the page opens only once it is saved as public", () => {
  render(<Page />);
  fireEvent.click(screen.getByRole("switch", { name: "Public" }));
  expect(screen.queryByRole("link", { name: "Open" })).toBeNull();
  cleanup();
  render(<Page saved={{ ...DEFAULT_STATUS_PAGE, public: true }} />);
  expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/status/survival");
});

test("the invite is asked for with how to join, and a wrong one does not hide", () => {
  const { container } = render(<Page saved={{ ...DEFAULT_STATUS_PAGE, discord: "https://discord.gg/old" }} />);
  const type = (link: string) => fireEvent.change(container.querySelector('input[type="url"]')!, { target: { value: link } });
  const join = () => fireEvent.click(screen.getByRole("switch", { name: "How to join" }));
  expect(screen.queryByLabelText("Invite to your Discord")).toBeNull();
  join();
  type("https://example.org");
  join();
  expect(value()).toMatchObject({ discord: "https://discord.gg/old", parts: { join: false } });
  join();
  type("https://discord.gg/abc");
  join();
  expect(value()).toMatchObject({ discord: "https://discord.gg/abc", parts: { join: false } });
});

test("the upload is one for the status page, and goes into the page as it is by then", async () => {
  let done = (_: Media) => {};
  const upload = vi.spyOn(api, "uploadBackground").mockImplementation(() => new Promise((resolve) => (done = resolve)));
  const { container } = render(<Page />);
  fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "castle.png", { type: "image/png" })] } });
  fireEvent.click(screen.getByRole("switch", { name: "Public" }));
  await act(async () => done(media));
  expect(value()).toMatchObject({ public: true, look: { background: media } });
  expect(upload.mock.lastCall!.slice(0, 2)).toEqual(["survival", "status"]);
});
