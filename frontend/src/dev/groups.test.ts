import { expect, test } from "vitest";

import { dev } from "../api";
import { PUBLIC_KINDS } from "../api/sampleDev";
import { EVENTS, PUBLIC } from "./groups";

test("every event and every public page has its button once", () => {
  expect(EVENTS.flatMap(({ events }) => [...events]).toSorted()).toEqual(Object.keys(dev!.triggers).toSorted());
  expect(PUBLIC.flatMap(({ kinds }) => [...kinds]).toSorted()).toEqual([...PUBLIC_KINDS].toSorted());
});
