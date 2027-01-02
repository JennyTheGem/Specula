import type { FastifyInstance } from "fastify";
import { createGameLists, type Line, type ListOptions } from "./gameLists.ts";
import type { Parts } from "./parts.ts";
import { operatorsMark, readOperators } from "./playerLists.ts";
import { serverFiles } from "./serverFiles.ts";
import { operatorsOf, serverNow } from "./servers.ts";

export type Operators = ReturnType<typeof createOperators>;

/** Who is operator on each server. The game's own file is right, SQLite follows it. */
export function createOperators({ config, db, clock, steady, sessions, live, skins }: Pick<Parts, "config" | "db" | "clock" | "steady" | "sessions" | "live" | "skins">, line: Line, options?: ListOptions) {
  const { times, once, isThere, inTurn, isClosed, close, begin } = createGameLists({ db }, line, "Operators", options);
  const save = db.prepare("INSERT INTO operators (server, uuid, name) VALUES (?, ?, ?)");
  const clear = db.prepare("DELETE FROM operators WHERE server = ?");
  const filesOf = (id: string) => serverFiles(config.dataDir, id);
  /** The files that said nothing at the last look. */
  const broken = new Map<string, { mark: string; until: number }>();

  /** Takes over what is in the file. One that is missing or broken says nothing, so the last list stays. */
  async function follow(id: string) {
    const file = await readOperators(filesOf(id));
    if (file.state === "broken") broken.set(id, { mark: file.mark, until: steady() + times.broken });
    else broken.delete(id);
    sessions.change(() => {
      if (!isThere(id)) return;
      const before = operatorsOf(db, id);
      if (file.state !== "read") {
        // A new server has none before its first start.
        if (file.state === "broken" || before.length) once(id, `the list is ${file.state}. What Specula read last stays on the page.`);
        return;
      }
      const now = new Map(file.entries.map(({ uuid, name }) => [uuid, name]));
      if (before.length === now.size && before.every(({ uuid, name }) => now.get(uuid) === name)) return;
      clear.run(id);
      for (const [uuid, name] of now) save.run(id, uuid, name);
      for (const { uuid } of before) if (!now.delete(uuid)) skins.left(uuid);
      for (const uuid of now.keys()) skins.seen(uuid);
      live.send({ type: "server", server: serverNow({ db, config, clock }, id) });
    });
    return file;
  }

  /** Reads one server's list now. Never fails. calm: not one that said nothing a moment ago and is still the same. */
  const look = (id: string, calm = false) =>
    inTurn(id, async () => {
      if (isClosed() || !isThere(id)) return;
      const last = calm ? broken.get(id) : undefined;
      if (last && steady() < last.until && (await operatorsMark(filesOf(id))) === last.mark) return;
      await follow(id);
    }).catch((error: unknown) => once(id, error));

  return {
    look,
    /** Reads the lists of all servers, now and every 10 seconds. */
    begin: () => begin((id) => look(id, true)),
    close,
  };
}

export function operators(app: FastifyInstance, parts: Parts) {
  app.addHook("preClose", async () => parts.operators.close());
}
