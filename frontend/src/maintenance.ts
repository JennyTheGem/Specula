import { mayJoin, type JoinRules } from "../../shared/maintenance.ts";
import type { AlwaysJoin } from "../../shared/server.ts";

export * from "../../shared/maintenance.ts";
export type { AlwaysJoin } from "../../shared/server.ts";

/** Being an operator is all that lets them in. */
export const onlyAsOperator = (rules: JoinRules, banned: { player: string }[], name: string) => mayJoin(rules, banned, name) && !mayJoin({ ...rules, operators: [] }, banned, name);

/** Which text of maintenance.who fits. */
export const openTo = ({ operators, admins }: AlwaysJoin) => (operators ? (admins ? "both" : "operators") : admins ? "admins" : "picked");
