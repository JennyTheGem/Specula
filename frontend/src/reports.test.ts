import { expect, test } from "vitest";

import type { Report } from "./api";
import { writersOf } from "./reports";

const report = (by: string, from: Report["from"] = "discord"): Report => ({ id: "1", from, player: "TinkerTom", discord: null, by, at: 0, text: "x" });
const known = [{ player: "lena_baut", discord: "lena.b" }, { player: "lena_zwei", discord: "lena.b" }, { player: "Mossfox", discord: "mossfox" }, { player: "falter", discord: "oxid" }];

test("the players of a Discord person, by the whole Discord name only", () => {
  expect(writersOf(report("lena.b"), known)).toEqual(["lena_baut", "lena_zwei"]);
  expect(writersOf(report("mossfox"), known)).toEqual(["Mossfox"]);
  // A Minecraft name, a part, other letters, words every object has.
  for (const by of ["falter", "lena", "Lena.b", "constructor", ""]) expect(writersOf(report(by), known)).toEqual([]);
});

test("a name typed on the report page is nobody, whoever has it", () => {
  for (const by of ["lena.b", "mossfox", "Mossfox", "oxid"]) expect(writersOf(report(by, "page"), known)).toEqual([]);
});
