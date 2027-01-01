import { cleanup, fireEvent, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, expect, test } from "vitest";

import PlayerFace from "./components/PlayerFace";
import { FACES, faceOf } from "./faces";

afterEach(cleanup);

test("nine different faces, 8 by 8, only in their own colours", () => {
  for (const { name, colors, rows } of FACES) {
    expect(rows.map((row) => row.length), name).toEqual(Array(8).fill(8));
    expect([...new Set(rows.join(""))].sort(), name).toEqual(Object.keys(colors).sort());
  }
  expect(FACES).toHaveLength(9);
  expect(new Set(FACES.map(({ rows }) => rows.join(""))).size).toBe(9);
});

test("a player keeps their face, in any case, and every face gets used", () => {
  expect(faceOf("PixelFox").name).toBe("Steve");
  const names = Array.from({ length: 200 }, (_, i) => `Player${i}`);
  expect(names.map((name) => faceOf(name.toUpperCase()))).toEqual(names.map(faceOf));
  expect(new Set(names.map(faceOf)).size).toBe(9);
});

test("a skin that does not load leaves the drawn face, every pixel of it", () => {
  const { container } = render(createElement(PlayerFace, { name: "PixelFox", src: "/missing.png" }));
  expect(container.querySelector("rect")).toBeNull();
  fireEvent.error(container.querySelector("img")!);
  const widths = [...container.querySelectorAll("rect")].map((r) => Number(r.getAttribute("width")));
  expect(widths.reduce((a, b) => a + b, 0)).toBe(64);
});
