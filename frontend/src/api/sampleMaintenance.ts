import { checkPlan, mayJoin, standardMessage, type Maintenance, type MaintenancePlan } from "../maintenance";
import type { Server } from "./types";

const EMPTY: MaintenancePlan = { players: [], message: "" };

/** Who may join each server during maintenance. It stays when the mode is off, for the next time. */
export function createMaintenances(language: (id: string) => Maintenance["language"]) {
  const plans = new Map<string, MaintenancePlan>();
  const operators = new Map([
    ["survival", ["Mossfox"]],
    ["creative", ["Mossfox", "lena_baut"]],
  ]);
  const of = (id: string): Maintenance => ({ ...(plans.get(id) ?? EMPTY), operators: operators.get(id) ?? [], language: language(id) });
  return {
    of,
    /** False when nothing is different. */
    save(id: string, changes: Partial<MaintenancePlan>) {
      const { players, message } = of(id);
      const next = checkPlan({ players, message, ...changes });
      plans.set(id, next);
      return JSON.stringify(next) !== JSON.stringify({ players, message });
    },
    /** Everyone who could come in now. A ban always wins. */
    guests({ id, maintenance, whitelist, banned }: Server) {
      const { players, operators: ops } = of(id);
      const names = maintenance ? [...new Set([...ops, ...players])] : whitelist;
      return names.filter((name) => !mayJoin({ players: banned.map((ban) => ban.player), operators: [] }, name));
    },
    /** Who is on it and may not be. */
    strangers: ({ id, state, online }: Server) => (state === "online" ? online.map((p) => p.name).filter((name) => !mayJoin(of(id), name)) : []),
    text: (id: string) => of(id).message || standardMessage(language(id)),
    forget(id: string) {
      plans.delete(id);
      operators.delete(id);
    },
  };
}
