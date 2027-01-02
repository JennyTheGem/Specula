import { useDev } from "./dev/open";

/** Not true for localhost, so neither through an SSH tunnel. Undefined where nobody knows it. */
const isUnencrypted = () => window.isSecureContext === false;

/** Whether others on the way can read what this page sends. The dev tools can pretend it. */
export const useUnencrypted = import.meta.env.DEV
  ? function useUnencrypted() {
      return useDev((s) => s.unencrypted) || isUnencrypted();
    }
  : isUnencrypted;
