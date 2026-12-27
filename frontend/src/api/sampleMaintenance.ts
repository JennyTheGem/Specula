import { checkPlan, guests, mayJoin, standardMessage, type AlwaysJoin, type Maintenance, type MaintenancePlan } from "../maintenance";
import { samePlayer } from "../playerName";
import type { Server } from "./types";

const EMPTY: MaintenancePlan = { players: [], message: "" };

const ALWAYS: AlwaysJoin = { operators: true, admins: true };

/** Who may join each server during maintenance. It stays when the mode is off, for the next time. admins: their Minecraft names. */
export function createMaintenances(language: (id: string) => Maintenance["language"], admins: () => string[]) {
  const always = new Map<string, AlwaysJoin>();
  const plans = new Map<string, MaintenancePlan>();
  const operators = new Map([
    ["survival", ["Mossfox"]],
    ["creative", ["Mossfox", "lena_baut"]],
  ]);
  const of = (id: string): Maintenance => ({ ...(plans.get(id) ?? EMPTY), always: always.get(id) ?? ALWAYS, operators: operators.get(id) ?? [], admins: admins(), language: language(id) });
  return {
    of,
    /** False when nothing is different. */
    save(id: string, changes: Partial<MaintenancePlan>) {
      const { players, message } = of(id);
      const next = checkPlan({ players, message, ...changes });
      plans.set(id, next);
      return JSON.stringify(next) !== JSON.stringify({ players, message });
    },
    saveAlways: (id: string, changes: Partial<AlwaysJoin>) => void always.set(id, { ...of(id).always, ...changes }),
    /** Everyone who could come in now. */
    guests: ({ id, maintenance, whitelist, banned }: Server) => (maintenance ? guests(of(id), banned) : whitelist.filter((name) => !banned.some((ban) => samePlayer(ban.player, name)))),
    /** Who is on it and may not be. */
    strangers: ({ id, state, online, banned }: Server) => (state === "online" ? online.map((p) => p.name).filter((name) => !mayJoin(of(id), banned, name)) : []),
    text: (id: string) => of(id).message || standardMessage(language(id)),
    forget(id: string) {
      plans.delete(id);
      always.delete(id);
      operators.delete(id);
    },
  };
}
