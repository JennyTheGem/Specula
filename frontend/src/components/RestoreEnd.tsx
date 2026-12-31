import { useEffect } from "react";

import { backupTime } from "../backups";
import i18n from "../i18n";
import { useAccount, useStore } from "../store";
import { toast } from "./beyond/primitives/toast";

/** Says how a restore ended, on every page and to everyone who saw it run. */
export default function RestoreEnd() {
  const account = useAccount()?.id;
  useEffect(() => {
    // What the last account saw is not this one's news.
    const seen = new Set<string>();
    const look = () => {
      for (const { id, name, restoring, restored } of useStore.getState().real) {
        if (restoring) seen.add(id);
        else if (seen.delete(id) && restored) toast[restored.worked ? "success" : "error"](i18n.t(restored.worked ? "backups.restored" : "backups.restoreFailed", { name, when: backupTime(restored.of, i18n.resolvedLanguage) }), { key: `${id}/restore` });
      }
    };
    look();
    return useStore.subscribe(look);
  }, [account]);
  return null;
}
