import { create } from "zustand";

import { confirm, type ConfirmOptions } from "./components/beyond/primitives/dialog";
import i18n from "./i18n";
import { passwordNeeded } from "./store";

export type Question = Pick<ConfirmOptions, "title" | "description" | "confirmLabel" | "destructive">;
type Asked = Question & { id: number; answer: (sure: boolean) => void };

/** The question of PasswordDialog. asked stays while it closes. */
export const useSure = create<{ asked: Asked | null; open: boolean }>(() => ({ asked: null, open: false }));

let nextId = 0;

/** True once the password was right. A newer question cancels an open one. */
export function askPassword(question: Question) {
  const { open, asked: old } = useSure.getState();
  if (open) old?.answer(false);
  return new Promise<boolean>((resolve) => {
    const asked: Asked = {
      ...question,
      id: ++nextId,
      answer(sure) {
        resolve(sure);
        useSure.setState((s) => (s.asked === asked ? { open: false } : s));
      },
    };
    useSure.setState({ asked, open: true });
  });
}

/** Asks before something dangerous, in the same dialog also for the password when it is needed again. */
export const askSure = (question: Question) => (passwordNeeded() ? askPassword(question) : confirm({ ...question, cancelLabel: i18n.t("power.cancel") }));
