import { useEffect, useState } from "react";

import { api, type DiscordBot } from "../../api";
import { useStore } from "../../store";

/** The bot, kept current. Null without a token, undefined until it is there. */
export function useDiscord() {
  const [bot, setBot] = useState<DiscordBot | null>();
  const [failed, setFailed] = useState(false);
  const changed = useStore((s) => s.discordChanged);

  useEffect(() => {
    // A newer change drops the answer to an older one.
    let over = false;
    api.discord().then(
      (now) => {
        if (over) return;
        setBot(now);
        setFailed(false);
      },
      () => over || setFailed(true),
    );
    return () => {
      over = true;
    };
  }, [changed]);

  return { bot, failed };
}
