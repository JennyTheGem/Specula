import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import Failed from "./components/Failed";
import { useLive } from "./useLive";

let hidden = false;
let answers: { resolve: (data: string) => void; reject: (error: Error) => void }[] = [];
const ask = vi.fn(() => new Promise<string>((resolve, reject) => void answers.push({ resolve, reject })));

beforeEach(() => {
  hidden = false;
  answers = [];
  ask.mockClear();
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const open = (every?: number | null) => renderHook(({ changed }) => useLive(ask, changed, every), { initialProps: { changed: "a" } });
const tab = (away: boolean) =>
  act(() => {
    hidden = away;
    document.dispatchEvent(new Event("visibilitychange"));
  });
const answer = (nth: number, data: string) => act(async () => answers[nth].resolve(data));
const fail = (nth: number) => act(async () => answers[nth].reject(new Error("no")));
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const asked = () => ask.mock.calls.length;

test("a tab that comes back while a question runs asks once more after it, however often it came", async () => {
  const { result } = open();
  for (const away of [true, false, true, false, false]) tab(away);
  expect(asked()).toBe(1);
  await answer(0, "old");
  expect([asked(), result.current.data]).toEqual([2, "old"]);
  await pass(5_000);
  await answer(1, "new");
  expect([asked(), result.current.data]).toEqual([2, "new"]);
  // One round from there, not two.
  await pass(14_999);
  expect(asked()).toBe(2);
  await pass(1);
  expect(asked()).toBe(3);
  await pass(9_000);
  expect(asked()).toBe(3);
});

test("a tab that left again before the answer asks nothing until it is back", async () => {
  open();
  tab(true);
  tab(false);
  tab(true);
  await answer(0, "old");
  await pass(60_000);
  expect(asked()).toBe(1);
  tab(false);
  expect(asked()).toBe(2);
  await answer(1, "new");
  expect(asked()).toBe(2);
});

test("a tab that only leaves while a question runs asks nothing more", async () => {
  open();
  tab(true);
  await answer(0, "old");
  expect(asked()).toBe(1);
});

test("a part that left the page asks nothing more, also when its button is pressed late", async () => {
  const { result, unmount } = open();
  tab(false);
  act(() => result.current.again!());
  unmount();
  await answer(0, "old");
  result.current.again!();
  await pass(60_000);
  expect(asked()).toBe(1);
});

test("a question about something else takes the place of the one that was to come", async () => {
  const { result, rerender } = open();
  tab(false);
  act(() => result.current.again!());
  rerender({ changed: "b" });
  expect(asked()).toBe(2);
  await answer(0, "old");
  expect([asked(), result.current.data, result.current.trying]).toEqual([2, undefined, true]);
  await answer(1, "new");
  expect([asked(), result.current.data, result.current.trying]).toEqual([2, "new", false]);
});

test("a press before a question about something else shows that it tries until that answer is there", async () => {
  const { result, rerender } = open();
  await answer(0, "first");
  act(() => result.current.again!());
  rerender({ changed: "b" });
  await answer(1, "old");
  expect([asked(), result.current.data, result.current.trying]).toEqual([3, "first", true]);
  await answer(2, "new");
  expect([asked(), result.current.data, result.current.trying]).toEqual([3, "new", false]);
});

test("a first answer that fails or never comes is followed by the next question at once", async () => {
  const { result } = open();
  tab(false);
  await fail(0);
  expect([asked(), result.current.failed]).toEqual([2, true]);
  tab(false);
  await pass(10_000);
  expect([asked(), result.current.failed]).toEqual([3, true]);
  await answer(2, "new");
  expect([asked(), result.current.data, result.current.failed]).toEqual([3, "new", false]);
});

test("with null only a press asks again, also one while a question runs or in a hidden tab", async () => {
  const { result } = open(null);
  tab(false);
  await fail(0);
  await pass(60_000);
  expect(asked()).toBe(1);
  act(() => result.current.again!());
  act(() => result.current.again!());
  act(() => result.current.again!());
  tab(true);
  expect(asked()).toBe(2);
  await fail(1);
  expect([asked(), result.current.trying]).toEqual([3, true]);
  await answer(2, "new");
  await pass(60_000);
  expect([asked(), result.current.data, result.current.trying]).toEqual([3, "new", false]);
});

test("the button shows that it tries until the answer to its press is there, also when the tab came back too", async () => {
  function Part() {
    const { data, failed, again, trying } = useLive(ask);
    return failed ? <Failed again={again} trying={trying} /> : <p>{data}</p>;
  }
  render(<Part />);
  const busy = () => screen.getByRole("button", { name: "Try again" }).getAttribute("aria-busy");
  await fail(0);
  expect(busy()).toBeNull();
  await pass(15_000);
  expect(asked()).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  tab(false);
  expect(busy()).toBe("true");
  await fail(1);
  expect([asked(), busy()]).toEqual([3, "true"]);
  await fail(2);
  expect([asked(), busy()]).toEqual([3, null]);
});

test("in strict mode a signal asks once more too", async () => {
  renderHook(() => useLive(ask), { wrapper: StrictMode });
  const before = asked();
  tab(false);
  for (let nth = 0; nth < before; nth++) await answer(nth, "old");
  expect(asked()).toBe(before + 1);
  await answer(before, "new");
  expect(asked()).toBe(before + 1);
});
