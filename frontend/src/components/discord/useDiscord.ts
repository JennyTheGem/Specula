import { api } from "../../api";
import { useStore } from "../../store";
import { useLive } from "../../useLive";

const ask = () => api.discord();

/** The bot, kept current. Null without a token, undefined until it is there. */
export function useDiscord() {
  const changed = useStore((s) => s.discordChanged);
  const { data: bot, failed, again, trying } = useLive(ask, String(changed), null);
  return { bot, failed, again, trying };
}
