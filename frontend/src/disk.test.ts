import { expect, test } from "vitest";
import { applyEvent, startSession, useStore } from "./store";

test("how full the disk is stays until the next event, and goes with the session", () => {
  const disk = { level: "low" as const, free: 4e9, servers: [{ id: "survival", world: 1, backups: 2 }] };
  applyEvent({ type: "disk", disk });
  expect([useStore.getState().disk, useStore.getState().servers]).toEqual([disk, []]);
  startSession({ status: "signedOut" });
  expect(useStore.getState().disk).toBeNull();
});
