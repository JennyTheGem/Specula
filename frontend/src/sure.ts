import { create } from "zustand";

import { confirm, type ConfirmOptions } from "./components/beyond/primitives/dialog";
import type { DiscordPerson } from "./api";
import i18n from "./i18n";
import { passwordNeeded } from "./store";

export type Question = Pick<ConfirmOptions, "title" | "description" | "confirmLabel" | "destructive">;

let nextId = 0;

/** A dialog's question and the way to ask it. asked stays while it closes, a newer question gives an open one `no`. */
function asker<Q extends object, A>(no: A) {
  type Asked = Q & { id: number; answer: (answer: A) => void };
  const use = create<{ asked: Asked | null; open: boolean }>(() => ({ asked: null, open: false }));
  const ask = (question: Q) => {
    const { open, asked: old } = use.getState();
    if (open) old?.answer(no);
    return new Promise<A>((resolve) => {
      const asked: Asked = {
        ...question,
        id: ++nextId,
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

/** send: the action itself takes the password, every time. It answers like api.confirmPassword, failed is said when it throws, a function gets what it threw. */
type PasswordQuestion = Question & { send?: (password: string) => Promise<number | null>; failed?: string | ((error?: unknown) => string) };

/** PasswordDialog's: true once the password was right. */
export const [useSure, askPassword] = asker<PasswordQuestion, boolean>(false);

/** BanDialog's: the reason, it can be empty, how long in ms, null is forever, and whom to ban in Discord too. discord: who and where, only when that is possible. No ban: the whole answer is null. */
export const [useBan, askBan] = asker<{ name: string; discord?: DiscordPerson }, { reason: string; lasts: number | null; inDiscord: DiscordPerson | null } | null>(null);

/** Asks before something dangerous, in the same dialog also for the password when it is needed again. */
export const askSure = (question: Question) => (passwordNeeded() ? askPassword(question) : confirm({ ...question, cancelLabel: i18n.t("power.cancel") }));
