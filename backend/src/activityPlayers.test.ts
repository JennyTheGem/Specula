import { expect, test } from "vitest";
import type { ActivityPage } from "../../shared/activity.ts";
import { filled as withGame, FOX, fox, LENA, lena, TOM, tom } from "./testGame.ts";

const HOUR = 3_600_000;

test("every deed about a player keeps their id, also under another name, and it never leaves with the log", async () => {
  const { as, db, game, put, parts, start } = await withGame();
  const [olivia, mira] = [await as("olivia"), await as("mira")];
  const at = "/api/servers/survival";
  const ok = async (...[method, url, body]: Parameters<typeof mira.call>) => expect([url, (await olivia.call(method, at + url, body))[0]]).toEqual([url, expect.toSatisfy((status: number) => status < 300)]);
  const last = () => db.prepare("SELECT kind, details ->> '$.player', player FROM activity ORDER BY id DESC LIMIT 1").raw().get();
  const ask = ({ uuid, name }: typeof fox) => db.prepare("INSERT INTO joinRequests (server, uuid, name, at) VALUES ('survival', ?, ?, 0)").run(uuid, name).lastInsertRowid;

  await ok("PUT", "/whitelist/mossfox");
  expect(last()).toEqual(["listed", "Mossfox", FOX]);
  await ok("DELETE", "/whitelist/mossfox");
  expect(last()).toEqual(["unlisted", "Mossfox", FOX]);
  await ok("POST", `/requests/${ask({ ...fox, name: "OldFox" })}`, { accept: false });
  expect(last()).toEqual(["declined", "OldFox", FOX]);
  await ok("POST", `/requests/${ask(tom)}`, { accept: true });
  expect(last()).toEqual(["accepted", "TinkerTom", TOM]);
  await ok("PUT", "/bans/TinkerTom", { reason: "", lasts: HOUR, inDiscord: null });
  expect(last()).toEqual(["banned", "TinkerTom", TOM]);
  await ok("DELETE", "/bans/TinkerTom");
  expect(last()).toEqual(["unbanned", "TinkerTom", TOM]);
  await ok("PUT", "/bans/TinkerTom", { reason: "", lasts: HOUR, inDiscord: null });
  db.exec("UPDATE bans SET until = 1");
  await parts.bans.look("survival");
  expect(last()).toEqual(["banEnded", "TinkerTom", TOM]);

  const made = (await mira.call("POST", `${at}/links`, { name: "", lasts: HOUR, uses: 1, direct: true, note: "off" }))[1] as { address: string };
  await ok("POST", `/../../join/${made.address.split("/join/")[1]}`, { name: "lena_baut", note: "" });
  expect(last()).toEqual(["joinedByLink", "lena_baut", LENA]);

  put([{ ...fox, name: "@a", level: 4, bypassesPlayerLimit: false }], "survival", "ops.json");
  await parts.operators.look("survival");
  await ok("DELETE", `/operators/${FOX}`);
  expect(last()).toEqual(["deopped", FOX, FOX]);

  game.online = [{ ...lena, name: "Lena2" }];
  await start();
  await ok("POST", "/players/lena2/kick", { reason: "" });
  expect(last()).toEqual(["kicked", "Lena2", LENA]);

  // Any other entry has none, and the page of the log gets none at all.
  expect(db.prepare("SELECT DISTINCT kind FROM activity WHERE player IS NULL ORDER BY kind").pluck().all()).toEqual(["linkMade", "signIn", "started"]);
  const [status, page] = (await olivia.call("GET", "/api/activity")) as unknown as [number, ActivityPage];
  expect([status, page.entries.length]).toEqual([200, db.prepare("SELECT count(*) FROM activity").pluck().get()]);
  for (const id of [TOM, LENA]) expect(JSON.stringify(page)).not.toContain(id);
  expect(page.entries.find((entry) => entry.kind === "kicked")).toEqual({ id: expect.any(String), at: expect.any(Number), by: expect.any(Object), kind: "kicked", player: "Lena2", reason: "", server: expect.any(Object), playerThere: true });
});
