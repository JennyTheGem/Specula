import { expect, test } from "vitest";

import de from "./de.json";
import en from "./en.json";

const keys = (node: object, path = ""): string[] =>
  Object.entries(node).flatMap(([key, value]) => (typeof value === "object" ? keys(value, `${path}${key}.`) : `${path}${key}`));

test("German and English have the same keys", () => {
  expect(keys(de).sort()).toEqual(keys(en).sort());
});
