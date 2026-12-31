import { useEffect } from "react";
import { useOutletContext } from "react-router";

import { api } from "../../api";
import { useStore } from "../../store";
import { useLive } from "../../useLive";

const ask = () => api.discord();
const nobody = () => Promise.resolve(undefined);
// Its events tell every change. This is for a call that failed.
const EVERY = 60 * 60_000;
const NO_BOT = "specula-no-bot";

const hadNone = () => {
  try {
    return localStorage.getItem(NO_BOT) !== null;
  } catch {
    return false;
  }
};

function remember(none: boolean) {
  try {
    if (none) localStorage.setItem(NO_BOT, "1");
    else localStorage.removeItem(NO_BOT);
  } catch {
    // Storage is blocked: the nav settles once the answer is there.
  }
}

/** The one answer about the bot, kept current by the shell for every page. Only who manages a server may ask. */
export function useBot(admin: boolean) {
  const changed = useStore((s) => s.discordChanged);
  const { data: bot, failed, again, trying } = useLive(admin ? ask : nobody, String(changed), EVERY);
  useEffect(() => {
    if (bot !== undefined) remember(bot === null);
  }, [bot]);
  // Until the answer is there it is as it was the last time in this browser.
  return { bot, hasBot: bot === undefined ? !hadNone() : bot !== null, failed, again, trying };
}

/** bot: null without a token, undefined until it is there. hasBot says whether the nav leads to its page, or the line in the settings. */
export const useDiscord = () => useOutletContext<ReturnType<typeof useBot>>();
