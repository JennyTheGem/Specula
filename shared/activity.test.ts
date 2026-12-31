import { expect, test } from "vitest";
import { accountAdded, accountChanged, changedParts } from "./activity.ts";
import type { Access } from "./contract.ts";

const is = (servers: Access["servers"], admin = false): Access => ({ admin, servers });

test("the log says on how many servers someone is what, admins of a server too", () => {
  expect(accountAdded("nora", is({ survival: "admin", creative: "helper", modded: "admin" }))).toEqual({ kind: "accountAdded", account: "nora", role: { admin: 2, moderator: 0, helper: 1 } });
  expect(accountAdded("adam", is({ survival: "admin" }, true))).toMatchObject({ role: "admin" });
  expect(accountChanged("nora", ["role"], is({ survival: "moderator" }))).toMatchObject({ role: { admin: 0, moderator: 1, helper: 0 } });
});

test("another role on a server is a change of the role, one more or less a change of the servers", () => {
  const parts = (before: Access, after: Access) => changedParts(before, after, false);
  expect(parts(is({ survival: "moderator" }), is({ survival: "admin" }))).toEqual(["role"]);
  expect(parts(is({ survival: "admin" }), is({ survival: "helper", creative: "admin" }))).toEqual(["role", "servers"]);
  expect(parts(is({ survival: "admin" }), is({}))).toEqual(["servers"]);
  expect(parts(is({ survival: "admin" }), is({ survival: "admin" }))).toEqual([]);
  // From one server to all of them, and back.
  expect(parts(is({ survival: "admin" }), is({ survival: "admin" }, true))).toEqual(["role"]);
  expect(parts(is({ survival: "helper" }, true), is({ survival: "admin" }))).toEqual(["role"]);
});

test("an entry about another owner says owner, not admin", () => {
  const owner = { ...is({ survival: "helper" }, true), coOwner: true } as const;
  expect(accountChanged("cora", ["servers"], owner)).toEqual({ kind: "accountChanged", account: "cora", parts: ["servers"], role: "coOwner" });
  expect(accountChanged("cora", ["password"], owner)).toEqual({ kind: "accountChanged", account: "cora", parts: ["password"] });
  expect(accountChanged("adam", ["servers"], is({}, true))).toMatchObject({ role: "admin" });
});
