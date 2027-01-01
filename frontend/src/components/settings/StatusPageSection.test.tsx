import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, type MapPage, type Media, type Server, type StatusPage } from "../../api";
import { DEFAULT_MAP_PAGE } from "../../api/mapPage";
import { SAMPLE_ICON } from "../../api/sampleIcon";
import { DEFAULT_STATUS_PAGE } from "../../api/statusPage";
import i18n from "../../i18n";
import StatusPageSection from "./StatusPageSection";

let server: Server;
beforeEach(async () => {
  localStorage.setItem("specula-sample-session", "admin");
  await new Promise<void>((done) => {
    const stop = api.connect((event) => {
      if (event.type === "server" && event.server.id === "survival") server = event.server;
      if (event.type === "ready") setTimeout(() => (stop(), done()));
    });
  });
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

function Page({ saved = DEFAULT_STATUS_PAGE, map = DEFAULT_MAP_PAGE, reportPage = false, listed = "no" }: { saved?: StatusPage; map?: MapPage; reportPage?: boolean; listed?: ComponentProps<typeof StatusPageSection>["listed"] }) {
  const [page, setPage] = useState(saved);
  const change = (patch: Partial<StatusPage>) => {
    seen({ ...page, ...patch });
    setPage({ ...page, ...patch });
  };
  return (
    <MemoryRouter>
      <StatusPageSection whitelist reportPage={reportPage} listed={listed} map={map} server={server} saved={saved} values={page} errors={{}} onChange={change} />
    </MemoryRouter>
  );
}

test("the preview follows the switches, as wide as the page is, and there is no position to pick", () => {
  const { container } = render(<Page saved={{ ...DEFAULT_STATUS_PAGE, look: { form: "center", background: null } }} />);
  const preview = () => container.querySelector(".joinPreview__page")!;
  expect(preview().hasAttribute("inert")).toBe(true);
  expect(preview().querySelector(".publicPage")!.getAttribute("data-form")).toBe("full");
  expect(screen.queryByRole("radio", { name: "Centred" })).toBeNull();
  expect(preview().querySelector(".uptime")).not.toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: "Uptime" }));
  expect(value().parts.uptime).toBe(false);
  expect(preview().querySelector(".uptime")).toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: "Who is playing" }));
  expect(preview().textContent).toContain("Waldkauz");
});

test("the preview shows the server's own icon, and the state's icon without one", () => {
  const lead = () => document.querySelector(".joinPreview__page .statusLead")!;
  const shown = () => [lead().querySelector("img")?.getAttribute("src") ?? null, lead().querySelector(".outcome__icon") !== null];
  render(<Page />);
  expect(shown()).toEqual([SAMPLE_ICON, false]);
  cleanup();
  server = { ...server, icon: null };
  render(<Page />);
  expect(shown()).toEqual([null, true]);
});

test("the preview shows players on the map only when the map page does", () => {
  const saved = { ...DEFAULT_STATUS_PAGE, parts: { ...DEFAULT_STATUS_PAGE.parts, map: true } };
  const src = () => document.querySelector(".joinPreview__page .map")!.getAttribute("src");
  const { rerender } = render(<Page saved={saved} />);
  expect(src()).not.toContain("players");
  rerender(<Page saved={saved} map={{ public: true, players: true }} />);
  expect(src()).toContain("players");
  screen.getByText("Open the full map");
});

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

test("the link to the report page shows once both are on, and its switch says what is missing", () => {
  const saved = { ...DEFAULT_STATUS_PAGE, parts: { ...DEFAULT_STATUS_PAGE.parts, report: true } };
  const link = (container: HTMLElement) => container.querySelector('.joinPreview__page a[href="/report/survival"]');
  const off = render(<Page saved={saved} />);
  screen.getByText("Shows once the report page is public.");
  expect(link(off.container)).toBeNull();
  cleanup();
  const on = render(<Page saved={saved} reportPage />);
  expect(link(on.container)).not.toBeNull();
  fireEvent.click(screen.getByRole("switch", { name: "Report a player" }));
  expect([value().parts.report, link(on.container)]).toEqual([false, null]);
});

test("the preview shows its sample players also while nobody knows who plays", () => {
  server = { ...server, state: "starting", online: [], onlineKnown: false };
  const { container } = render(<Page saved={{ ...DEFAULT_STATUS_PAGE, parts: { ...DEFAULT_STATUS_PAGE.parts, players: true, names: true } }} />);
  const preview = container.querySelector(".joinPreview__page")!.textContent;
  expect(preview).toContain("4 of 20 playing");
  expect(preview).toContain("Waldkauz");
});

test("the switch for names says when Minecraft's server list still shows them, only while it is off", () => {
  const usual = "The names and faces of everyone online";
  const still = usual + ". Minecraft's own server list still shows the names, its switch is on the Minecraft tab.";
  const always = usual + ". Minecraft's own server list always shows the names in this version.";
  const until = usual + ". Minecraft's own server list can still show the names until the next restart.";
  for (const [listed, off] of [["no", usual], ["yes", still], ["always", always], ["untilRestart", until]] as const) {
    render(<Page listed={listed} />);
    const names = () => screen.getByRole("switch", { name: "Who is playing" });
    const says = () => [off, usual].filter((text) => screen.queryByText(text));
    expect([listed, names().getAttribute("aria-checked"), says()[0]]).toEqual([listed, "false", off]);
    fireEvent.click(names());
    expect([listed, screen.queryByText(usual) !== null, ...[still, always, until].map((text) => screen.queryByText(text))]).toEqual([listed, true, null, null, null]);
    cleanup();
  }
});
