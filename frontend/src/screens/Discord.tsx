import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import Alert from "../components/beyond/primitives/alert";
import Skeleton from "../components/beyond/primitives/skeleton";
import BotDetails from "../components/discord/BotDetails";
import BotSetup from "../components/discord/BotSetup";
import Guilds from "../components/discord/Guilds";
import { useDiscord } from "../components/discord/useDiscord";
import { useStore } from "../store";
import { useTitle } from "../useTitle";
import "../components/discord/discord.css";

/** The one bot of the install. What it does for a server is in that server's settings. */
export default function Discord() {
  const { t } = useTranslation();
  const { bot, failed } = useDiscord();
  const loaded = useStore((s) => s.loaded);
  const heading = useRef<HTMLHeadingElement>(null);
  useTitle(t("discord.title"));

  // With the token the other half of the page comes, and what had the focus is gone.
  const set = bot === undefined ? undefined : bot !== null;
  const before = useRef(set);
  useLayoutEffect(() => {
    if (before.current !== undefined && before.current !== set && document.activeElement === document.body) heading.current?.focus();
    before.current = set;
  }, [set]);

  return (
    <div>
      <header className="pageHead">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            {t("discord.title")}
          </h1>
          <p>{t("discord.hint")}</p>
        </div>
      </header>
      {failed && (
        <Alert className="loadingPage" tone="danger">
          {t("login.failed")}
        </Alert>
      )}
      {(bot === undefined || !loaded) && !failed && <Skeleton className="loadingPage" role="status" aria-hidden={false} aria-label={t("discord.loading")} />}
      {loaded && bot === null && <BotSetup />}
      {loaded && bot && (
        <>
          <BotDetails bot={bot} />
          {/* Before it was online once nobody knows them. */}
          {bot.applicationId !== null && <Guilds bot={bot} />}
        </>
      )}
    </div>
  );
}
