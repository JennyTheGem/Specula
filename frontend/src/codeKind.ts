import { readSetupCode, SETUP_LETTERS } from "../../shared/setupCode.ts";

const RECOVERY = new RegExp(`^[${SETUP_LETTERS}]{16}$`);

/** What someone typed for two-factor, as kindOf in backend/src/auth/twoFactor.ts reads it: blanks, hyphens and upper or lower case do not matter. Null when it can be neither, then it is not worth a try. */
export function codeKind(typed: string): "app" | "recovery" | null {
  const text = readSetupCode(typed);
  return /^\d{6}$/.test(text) ? "app" : RECOVERY.test(text) ? "recovery" : null;
}
