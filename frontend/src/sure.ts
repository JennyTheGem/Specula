import type { ReactNode } from "react";
import { create } from "zustand";

import { confirm, type ConfirmOptions } from "./components/beyond/primitives/dialog";
import type { Account, DiscordPerson, Typed } from "./api";
import i18n from "./i18n";
import { accountId, passwordNeeded } from "./store";

/** box: a choice that belongs to the question, such as DeopBox. It stands below the text, whoever asks keeps what was chosen. A function hears whether the answer is on its way. gone: for a question about an account, asked with every new list while it is open. undefined: it still stands. Anything else closes it, a text is said too. back: who gets the focus when it closes, null is whoever had it. */
export type Question = Pick<ConfirmOptions, "title" | "description" | "confirmLabel" | "destructive"> & { box?: ReactNode | ((busy: boolean) => ReactNode); gone?: (accounts: Account[]) => string | undefined; back?: () => HTMLElement | null | undefined };

let nextId = 0;

/** A dialog's question and the way to ask it. account: whose it is, empty for nobody. asked stays while it closes, a newer question gives an open one `no`. */
function asker<Q extends object, A>(no: A) {
  type Asked = Q & { id: number; account: string; answer: (answer: A) => void };
  const use = create<{ asked: Asked | null; open: boolean }>(() => ({ asked: null, open: false }));
  const ask = (question: Q) => {
    const { open, asked: old } = use.getState();
    if (open) old?.answer(no);
    return new Promise<A>((resolve) => {
      const asked: Asked = {
        ...question,
        id: ++nextId,
        account: accountId() ?? "",
        answer(answer) {
          // Closed first: the focus is back where it was before the caller takes a row away.
          use.setState((s) => (s.asked === asked ? { open: false } : s));
          resolve(answer);
        },
      };
      use.setState({ asked, open: true });
    });
  };
  return [use, ask] as const;
}

/** plain: without the password. send: the action itself takes the password and the code, every time. It answers like api.confirmPassword, failed is said when it throws, a function gets what it threw. */
type PasswordQuestion = Question & { plain?: boolean; send?: (typed: Typed) => Promise<number | null>; failed?: string | ((error?: unknown) => string) };

/** PasswordDialog's: true once the password was right, or right away for a plain one. */
export const [useSure, askPassword] = asker<PasswordQuestion, boolean>(false);

/** BanDialog's: the reason, it can be empty, how long in ms, null is forever, and whom to ban in Discord too. discord: who and where, only when that is possible. No ban: the whole answer is null. */
export const [useBan, askBan] = asker<{ name: string; discord?: DiscordPerson }, { reason: string; lasts: number | null; inDiscord: DiscordPerson | null } | null>(null);

/** Asks before something dangerous, in the same dialog also for the password when it is needed again. */
export function askSure({ box, back, ...question }: Question) {
  if (passwordNeeded()) return askPassword({ ...question, box, back });
  // confirm() has no place for these two.
  return box || back ? askPassword({ ...question, box, back, plain: true }) : confirm({ ...question, cancelLabel: i18n.t("power.cancel") });
}
