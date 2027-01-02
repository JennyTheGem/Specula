import { existsSync, readdirSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { TABLE } from "../../shared/minecraftVersions.ts";
import { filledApp } from "./testAccounts.ts";
import { testFolder } from "./testParts.ts";

const NEW = { name: " Sky Block ", type: "Paper", version: "1.21.11", memory: 3 };

/** The filled app, with nora who is admin of survival only. */
async function filled(given: Parameters<typeof filledApp>[0] = {}) {
  const all = await filledApp({ ...given, config: { dataDir: testFolder(), ...given.config } });
  await all.fill.account("nora", { roles: { survival: "admin", creative: "helper" } });
  const { db, config } = all.parts;
  return {
    ...all,
    as: async (name: string) => {
      const page = all.open();
      await page.signIn(name);
      return page;
    },
    folders: () => (existsSync(join(config.dataDir, "servers")) ? readdirSync(join(config.dataDir, "servers")).sort() : []),
    servers: () => db.prepare("SELECT id FROM servers WHERE removedAt IS NULL ORDER BY rowid").pluck().all(),
    log: () => db.prepare("SELECT kind, name, server, serverName FROM activity WHERE kind NOT LIKE 'signIn%' ORDER BY id").raw().all(),
  };
}

test("an added server is stopped, has its folder, port and loader, and every page that may see it hears it at once", async () => {
  const { parts, as, folders, log } = await filled();
  const [page, nora] = [await as("adam"), await as("nora")];
  const [stream, hers] = [await page.listen(), await nora.listen()];
  expect(await page.call("POST", "/api/servers", NEW)).toEqual([204, ""]);
  const { loader, installer } = TABLE.Paper["1.21.11"];
  expect(parts.db.prepare("SELECT * FROM servers WHERE id = 'sky-block'").get()).toEqual({ id: "sky-block", name: "Sky Block", type: "Paper", version: "1.21.11", memory: 3, cpu: null, port: 25565, loader, installer, createdAt: expect.any(Number), removedAt: null, shouldRun: 0, state: "offline", stateSince: null, trouble: null, restartAfterCrash: 1, crashTries: 0, nextTryAt: null, stopOnLowDisk: 1, ranWith: null, online: null, lastBackup: 0 });
  expect(folders()).toEqual(["sky-block"]);
  expect(stream.heard().slice(-2)).toEqual([{ type: "server", server: expect.objectContaining({ id: "sky-block", name: "Sky Block", state: "offline", memory: { used: 0, limit: 3, saved: 3 } }) }, { type: "activity" }]);
  expect(hers.text()).not.toContain("sky-block");
  expect(log()).toEqual([["serverAdded", "adam", "sky-block", "Sky Block"]]);
  parts.live.close();
});

test("only these four fields with values that Specula offers make a server, and nothing is left of any other", async () => {
  const { parts, as, folders, servers } = await filled({ config: { serverPorts: { from: 25565, to: 25565 } } });
  const page = await as("olivia");
  const bad: object[] = [
    ...["", "  ", "x".repeat(33), "a\nb", 1, null].map((name) => ({ name })),
    ...["Bukkit", "__proto__", ["Paper"]].map((type) => ({ type })),
    ...["LATEST", "1.16.5", "__proto__", null].map((version) => ({ version })),
    ...[1, 0, -1, 2.5, "4", null, Math.floor(totalmem() / 2 ** 30) + 1].map((memory) => ({ memory })),
    ...["id", "port", "loader", "env", "cpu", "path"].map((field) => ({ [field]: 1 })),
    { name: undefined },
  ];
  for (const some of bad) expect([some, await page.call("POST", "/api/servers", { ...NEW, ...some })]).toEqual([some, [400, { error: "invalid" }]]);
  expect(await page.call("POST", "/api/servers", { ...NEW, name: "SURVIVAL " })).toEqual([409, { error: "taken" }]);
  expect([servers(), folders()]).toEqual([["survival", "creative"], []]);
  expect((await page.send("POST", "/api/servers", NEW)).statusCode).toBe(204);
  expect(await page.call("POST", "/api/servers", { ...NEW, name: "One more" })).toEqual([409, { error: "portsFull" }]);
  expect(folders()).toEqual(["sky-block"]);
  parts.live.close();
});

test("two at once with one name leave one server, and the id of a removed one never comes back", async () => {
  const { as, servers, folders } = await filled();
  const page = await as("adam");
  const answers = await Promise.all([page.send("POST", "/api/servers", NEW), page.send("POST", "/api/servers", NEW)]);
  expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([204, 409]);
  expect([servers().length, folders().length]).toEqual([3, 1]);
  // It was removed long ago.
  expect((await page.send("POST", "/api/servers", { ...NEW, name: "Old" })).statusCode).toBe(204);
  expect(servers()).toContain("old-2");
});

test("whoever lost the right while the folder was made adds nothing", async () => {
  const { parts, as, servers, folders, ids } = await filled();
  const page = await as("adam");
  const { change } = parts.sessions;
  parts.sessions.change = (work) => {
    parts.db.prepare("UPDATE accounts SET admin = 0 WHERE id = ?").run(ids.adam);
    return change(work);
  };
  expect(await page.call("POST", "/api/servers", NEW)).toEqual([403, { error: "forbidden" }]);
  expect([servers(), folders()]).toEqual([["survival", "creative"], []]);
});
