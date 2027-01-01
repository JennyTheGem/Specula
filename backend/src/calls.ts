import type { FastifyInstance } from "fastify";
import { CALLS, type Calls } from "../../shared/calls.ts";
import { askAgain } from "./auth/gate.ts";
import type { Db } from "./db.ts";
import type { Parts } from "./parts.ts";

const BODY = { body: { type: "object", additionalProperties: false, properties: Object.fromEntries(CALLS.map((call) => [call, { type: "boolean" }])) } };

/** Which calls to others are allowed now. Read it again after every await. */
export function readCalls(db: Db): Calls {
  const off = new Set(db.prepare<[], string>("SELECT call FROM callsOff").pluck().all());
  return Object.fromEntries(CALLS.map((call) => [call, !off.has(call)])) as Calls;
}

/** The switches for calls to others. */
export function calls(app: FastifyInstance, parts: Parts) {
  const { db, sessions, log, live, skins } = parts;

  app.get("/api/calls", { config: { access: "admin" } }, async () => readCalls(db));

  app.patch<{ Body: Partial<Calls> }>("/api/calls", { config: { access: "admin" }, schema: BODY }, async (request) =>
    sessions.change(() => {
      const { account } = askAgain(parts, request);
      const before = readCalls(db);
      for (const call of CALLS) {
        const on = request.body[call];
        if (on === undefined || on === before[call]) continue;
        db.prepare(on ? "DELETE FROM callsOff WHERE call = ?" : "INSERT INTO callsOff (call) VALUES (?)").run(call);
        log.add(account, { kind: "callSwitched", call, on });
        live.send({ type: "calls" });
        if (call === "skins") live.send({ type: "skins", on });
      }
      // They may be allowed again.
      sessions.after(skins.wake);
      return readCalls(db);
    }),
  );
}
