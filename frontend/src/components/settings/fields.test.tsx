import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, test } from "vitest";

import i18n from "../../i18n";
import { NumberField } from "./fields";

const LIMITS = { min: 0, max: 168 };
function Host({ first, strict }: { first: number; strict?: boolean }) {
  const [value, setValue] = useState(first);
  return (
    <>
      <NumberField label="Wait" strict={strict} value={value} limits={LIMITS} error={value >= 0 && value <= 168 ? undefined : "Wrong"} onChange={setValue} />
      <output>{String(value)}</output>
    </>
  );
}
afterEach(cleanup);

const field = () => screen.getByRole<HTMLInputElement>("spinbutton");
const type = (value: string) => {
  field().focus();
  fireEvent.change(field(), { target: { value } });
};
const now = () => [screen.getByRole("status").textContent, field().value, field().getAttribute("aria-invalid")];
async function start(first: number, language: string, strict?: boolean) {
  cleanup();
  await i18n.changeLanguage(language);
  render(<Host first={first} strict={strict} />);
}

test("a step from text that is no whole number goes on from the last number, leaving it or Enter marks it", async () => {
  const more = () => screen.getByRole("button", { name: /more|mehr/ });
  const steps = [() => fireEvent.keyDown(field(), { key: "ArrowUp" }), () => void (fireEvent.pointerDown(more(), { button: 0 }), fireEvent.pointerUp(more())), () => fireEvent.click(more(), { detail: 0 })];
  for (const language of ["en", "de"])
    for (const text of ["25.5", "25,5", "abc"]) {
      for (const step of steps) {
        await start(24, language, true);
        type(text);
        step();
        expect([language, text, ...now()]).toEqual([language, text, "25", "25", null]);
      }
      for (const leave of [() => fireEvent.blur(field()), () => fireEvent.keyDown(field(), { key: "Enter" })]) {
        await start(24, language, true);
        type(text);
        leave();
        expect([language, text, ...now()]).toEqual([language, text, "NaN", "", "true"]);
      }
    }
});

test("a number from 1000 can be edited as it is shown", async () => {
  for (const language of ["en", "de"]) {
    await start(1, language, true);
    type("1680");
    fireEvent.blur(field());
    expect(now()).toEqual(["1680", "1680", "true"]);
    type(field().value.slice(0, -1));
    fireEvent.blur(field());
    expect(now()).toEqual(["168", "168", null]);
  }
});

test("a fraction never becomes another number in the other fields, and groups of digits still read", async () => {
  const typed = async (first: number, language: string, text: string) => {
    await start(first, language);
    type(text);
    fireEvent.blur(field());
    return screen.getByRole("status").textContent;
  };
  for (const language of ["en", "de"]) for (const text of ["1.5", "1,5", "12.75", "abc", ""]) expect([language, text, await typed(7, language, text)]).toEqual([language, text, "7"]);
  expect([await typed(7, "en", "10,000"), await typed(7, "de", "10.000"), await typed(7, "en", "12")]).toEqual(["10000", "10000", "12"]);
  // What is left of 10,000 after a digit was deleted.
  expect([await typed(10_000, "en", "10,00"), await typed(10_000, "de", "10.00")]).toEqual(["1000", "1000"]);
  for (const language of ["en", "de"]) for (const text of ["1.5", "1,5"]) expect([language, text, await typed(10_000, language, text)]).toEqual([language, text, "10000"]);
});
