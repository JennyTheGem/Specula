import { ApiError, MustChangePasswordError } from "./api";
import { toast } from "./components/beyond/primitives/toast";
import i18n from "./i18n";
import { toTitle } from "./ownerQuestion";
import { accountId, askWho } from "./store";

/** Whether someone else than `from`, whom a form was opened for, is signed in by now. Then it says so. Someone who is only signed out reads that on the sign in page. unasked: the backend said so, and nobody answered who it is. */
export function isSomeoneElse(from: string, unasked = false) {
  const now = accountId();
  if (now === undefined || (now === from && !unasked)) return false;
  // Once their page is there: the last one takes its messages and its focus along.
  setTimeout(() => {
    toast.error(i18n.t("account.someoneElse"));
    // A field of their own page can have it already.
    if (now !== from && !document.activeElement?.matches("main input")) toTitle();
  });
  return true;
}

/** The same for a call of the own account that failed, such as a form with the own password. True: nothing was changed, and what was typed has to go. */
export async function wasForSomeoneElse(from: string, error: unknown) {
  const told = error instanceof ApiError && error.code === "otherAccount";
  // Their account can be refused before the backend looks whose form it is.
  if (!told && !(error instanceof ApiError && error.code === "forbidden") && !(error instanceof MustChangePasswordError)) return false;
  return isSomeoneElse(from, await askWho().then(() => false, () => told));
}
