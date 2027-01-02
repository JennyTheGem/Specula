import type { FastifyInstance } from "fastify";
import { askAgain } from "./auth/gate.ts";
import { Refusal } from "./http/errors.ts";
import { planOf, rulesChanged } from "./maintenance.ts";
import type { Player } from "./mojang.ts";
import type { Parts } from "./parts.ts";

const BODY = { body: { type: "object", additionalProperties: false, required: ["name"], properties: { name: { type: ["string", "null"] } } } };

/** A name came or went: who can join during maintenance is part of every server's settings. */
export function namesChanged({ db, clock, live, sessions, whitelist }: Parts) {
  for (const serverId of db.prepare<[], string>("SELECT id FROM servers WHERE removedAt IS NULL").pluck().all()) {
    live.send({ type: "settings", serverId });
    if (planOf(db, serverId).since === null) continue;
    rulesChanged(db, serverId, clock());
    sessions.after(() => void whitelist.look(serverId));
  }
}

/** An overall admin's own name in Minecraft. */
export function minecraftName(app: FastifyInstance, parts: Parts) {
  const { db, sessions, log, live, mojang, skins } = parts;
  const isTaken = db.prepare<[string, string | null, string]>("SELECT 1 FROM accounts WHERE (minecraftName = ? OR minecraftUuid = ?) AND id <> ?");
  const saved = db.prepare<[string], Player | { name: null; uuid: null }>("SELECT minecraftName AS name, minecraftUuid AS uuid FROM accounts WHERE id = ?");
  const save = db.prepare("UPDATE accounts SET minecraftName = ?, minecraftUuid = ? WHERE id = ?");
  /** Whose name is looked up right now. */
  const running = new Set<string>();

  /** null removes it. False when another account has it. */
  app.put<{ Body: { name: string | null } }>("/api/session/minecraftName", { config: { access: "admin" }, schema: BODY }, async (request): Promise<boolean> => {
    const { name } = request.body;
    const id = request.me!.account.id;
    // Else an older one that is slow could win over a newer one.
    if (running.has(id)) throw new Refusal("wait", 1000);
    running.add(id);
    try {
      const known = sessions.change(() => {
        askAgain(parts, request);
        if (name !== null && isTaken.get(name, null, id)) return false;
        return name !== null && saved.get(id)!.name === name ? true : null;
      });
      if (known !== null) return known;
      const player = name === null ? null : await mojang.playerCalled(name);
      return sessions.change(() => {
        const { account } = askAgain(parts, request);
        if (player && isTaken.get(player.name, player.uuid, id)) return false;
        const before = saved.get(id)!;
        if (before.name === (player?.name ?? null) && before.uuid === (player?.uuid ?? null)) return true;
        save.run(player?.name ?? null, player?.uuid ?? null, id);
        if (player) skins.seen(player.uuid);
        live.tell(id, { type: "minecraftName", name: player?.name ?? null });
        live.send({ type: "accounts" });
        namesChanged(parts);
        log.add(account, player ? { kind: "minecraftNameSet", player: player.name } : { kind: "minecraftNameRemoved" });
        return true;
      });
    } finally {
      running.delete(id);
    }
  });
}
