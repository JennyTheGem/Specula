import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { useBackdropCovered } from "../backdropCover";
import "../i18n";
import PublicPage from "./PublicPage";

const picture = { url: "blob:1", kind: "image" as const, name: "sky.png" };
const stub = (reduced: boolean) => {
  vi.stubGlobal("matchMedia", () => ({ matches: reduced, addEventListener() {}, removeEventListener() {} }));
  for (const name of ["ResizeObserver", "IntersectionObserver"]) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} });
};
const show = (background: typeof picture | { url: string; kind: "video"; name: string }, preview?: boolean) =>
  render(<PublicPage look={{ background, form: "side" }} preview={preview}>x</PublicPage>);
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a video plays without sound, in a loop and in place", () => {
  stub(false);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  const video = show({ url: "blob:2", kind: "video", name: "rain.mp4" }).container.querySelector("video")!;
  expect([video.muted, video.loop, video.playsInline]).toEqual([true, true, true]);
});

test("under reduced motion a picture is drawn once, so a moving one holds still", () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  stub(false);
  expect(show(picture).container.querySelector(".beyMedia canvas")).toBeNull();
  cleanup();
  stub(true);
  expect(show(picture).container.querySelector(".beyMedia canvas")).not.toBeNull();
});

test("the light rests behind a background, not for a preview, and returns when the file cannot be shown", () => {
  stub(false);
  const { unmount } = show(picture);
  expect(useBackdropCovered.getState()).toBe(true);
  unmount();
  expect(useBackdropCovered.getState()).toBe(false);

  show(picture, true);
  expect(useBackdropCovered.getState()).toBe(false);
  cleanup();

  const { container } = show(picture);
  act(() => void fireEvent.error(container.querySelector(".beyMedia img")!));
  expect(container.querySelector(".beyMedia")).toBeNull();
  expect(useBackdropCovered.getState()).toBe(false);
});

test("the preview brings no second main part", () => {
  stub(false);
  expect(show(picture).container.querySelector("main.gateMain")).not.toBeNull();
  cleanup();
  const { container } = show(picture, true);
  expect([container.querySelector("main"), container.querySelector("div.gateMain")?.textContent]).toEqual([null, "x"]);
});
