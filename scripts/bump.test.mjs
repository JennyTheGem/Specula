import { expect, test } from "vitest";

import { raise } from "./bump.mjs";

test("a step resets what stands behind it, and nonsense is refused", () => {
  expect([raise("0.10.3", "patch"), raise("0.10.3", "minor"), raise("0.10.3", "major")]).toEqual(["0.10.4", "0.11.0", "1.0.0"]);
  expect(() => raise("0.10.3", "constructor")).toThrow();
  expect(() => raise("0.10", "patch")).toThrow();
});
