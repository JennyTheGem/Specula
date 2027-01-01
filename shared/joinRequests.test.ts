import { expect, test } from "vitest";
import { answered, withRequest } from "./joinRequests.ts";
import type { JoinRequest } from "./server.ts";

const ask = (id: string, name: string, discord: string | null): JoinRequest => ({ id, name, discord, at: 0 });
const ids = (requests?: JoinRequest[]) => requests?.map((r) => r.id);

test("a newer request replaces only the older one of the same Discord person", () => {
  const open = [ask("link", "Wald", null), ask("ben", "Wald", "ben.b")];
  expect(ids(withRequest(open, ask("new", "Other", "ben.b")))).toEqual(["new", "link"]);
  expect(ids(withRequest(open, ask("new", "Wald", null)))).toEqual(["new", "link", "ben"]);
  expect(ids(withRequest(open, ask("new", "Wald", "wanda.w")))).toEqual(["new", "link", "ben"]);
});

test("accepting closes the others with that name, declining only that one", () => {
  const server = { whitelist: ["Moss", "wald"], discordNames: [{ player: "wald", discord: "old" }], requests: [ask("link", "Wald", null), ask("ben", "WALD", "ben.b"), ask("x", "Other", "x")] };
  expect(answered(server, "gone", true)).toBeNull();
  expect(ids(answered(server, "link", false)?.requests)).toEqual(["ben", "x"]);
  const link = answered(server, "link", true)!;
  expect([ids(link.requests), link.whitelist, "discordNames" in link]).toEqual([["x"], ["Wald", "Moss"], false]);
  expect(answered(server, "ben", true)).toMatchObject({ requests: [{ id: "x" }], discordNames: [{ player: "WALD", discord: "ben.b" }] });
});
