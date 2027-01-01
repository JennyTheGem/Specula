import { expect, test } from "vitest";
import { LINK_REFUSALS } from "../../shared/bot.ts";
import { asTyped, TEXTS, textOf } from "./texts.ts";

test("every text is there in both languages, with the same places to fill in", () => {
  const places = (text: string) => text.match(/\{\w+\}/g)?.sort() ?? [];
  for (const [name, text] of Object.entries(TEXTS)) {
    expect([name, Object.keys(text)]).toEqual([name, ["en", "de"]]);
    expect([name, Object.values(text).every((one) => one.trim().length > 0), places(text.de)]).toEqual([name, true, places(text.en)]);
  }
  expect(Object.keys(TEXTS)).toEqual(expect.arrayContaining([...LINK_REFUSALS]));
});

test("German for de, English for every other language, and a value is never filled in twice", () => {
  expect(["de", "en-US", "fr", "", "__proto__"].map((locale) => textOf("pick", locale))).toEqual(["Server auswählen", ...Array(4).fill("Pick a server")]);
  expect(textOf("requestsFull", "en-GB", { server: "{server}" })).toContain("**{server}**");
  expect(asTyped("Söüß 1 _x_")).toBe("Söüß 1 \\_x\\_");
});
