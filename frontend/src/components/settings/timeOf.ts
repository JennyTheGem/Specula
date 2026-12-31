import { ruleTime, type RuleKey } from "../../../../shared/gameRules.ts";
import { isStopped } from "../../actions";
import type { Server } from "../../api";

/** When a change of this setting counts. While the server runs that is up to the version that runs, else to the one in the draft. */
export const timeOf = (key: RuleKey, server: Pick<Server, "version" | "state">, draft: string) => ruleTime(key, isStopped(server) ? draft : server.version, draft);
