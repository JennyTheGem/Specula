import { useLayoutEffect, useRef } from "react";

import { mayChange } from "./access";
import type { Account } from "./api";
import { toast } from "./components/beyond/primitives/toast";
import i18n from "./i18n";
import { accountId, accountNow } from "./store";
import { askPassword, useSure, type Question } from "./sure";

type OwnerQuestion = Question & { done: string; failed: string | ((error?: unknown) => string); send: (password: string) => Promise<number | null> };

/** After the button that was pressed may be gone. The title of a page that loads or is not there takes no focus, the page does. */
export const toTitle = () =>
  requestAnimationFrame(() => {
    const title = document.querySelector<HTMLElement>("h1:not([inert] *)");
    title?.focus();
    if (!title || document.activeElement !== title) document.querySelector("main")?.focus({ preventScroll: true });
  });

/** Closes a question about an account that is not theirs to change any more, and says why unless their own role changed. One that was removed stays: that is told when it is answered. */
export const notMine = ({ id, name }: Pick<Account, "id" | "name">) => {
  const before = accountNow()?.owner;
  return (accounts: Account[]) => {
    const me = accountNow();
    const account = accounts.find((a) => a.id === id);
    if (!me || !account || mayChange(me, account)) return undefined;
    return me.owner === before ? i18n.t("accounts.gone", { name }) : "";
  };
};

/** Asks before an owner role moves, with the password every time. mine: whether the signed-in account still has the role it needs for that. Once it is gone the question closes, and no focus is lost. */
export function useOwnerQuestion(mine: boolean) {
  const asked = useRef<unknown>(null);
  const had = useRef(mine);
  useLayoutEffect(() => {
    const lost = had.current && !mine;
    had.current = mine;
    if (!lost) return;
    const now = useSure.getState();
    const open = now.open && now.asked === asked.current;
    if (open) now.asked?.answer(false);
    if (open || document.activeElement === document.body) toTitle();
  }, [mine]);

  return ({ done, send, ...question }: OwnerQuestion) => {
    const sure = askPassword({
      ...question,
      // Says so in here: the question may be gone by then, after the back button.
      send: async (password) => {
        const from = accountId();
        const left = await send(password);
        if (left !== null && accountId() === from) toast.success(done);
        return left;
      },
    });
    asked.current = useSure.getState().asked;
    return sure;
  };
}
