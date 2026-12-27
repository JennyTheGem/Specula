import { expect, test } from "vitest";

import { cleanLook, DEFAULT_LOOK } from "./look";

test("a stored look that does not fit falls back, value by value", () => {
  expect(cleanLook({ accent: "#8B5EF4", light: false, glass: 0.4 })).toEqual({ accent: "#8B5EF4", light: false, glass: 0.4 });
  expect(cleanLook({ accent: "red;}", light: "no", glass: NaN })).toEqual(DEFAULT_LOOK);
  expect(cleanLook({ accent: "#fff", light: false, glass: 7 })).toEqual({ ...DEFAULT_LOOK, light: false });
  expect(cleanLook(null)).toEqual(DEFAULT_LOOK);
});
