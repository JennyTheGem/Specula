import { useTranslation } from "react-i18next";

import type { DiscordBot } from "../../api";

/** The bot in one line for who manages only some servers. Nothing to press, its invite is for overall admins and its token for the main owner. */
export default function BotState({ bot: { state } }: { bot: DiscordBot }) {
  const { t } = useTranslation();
  return (
    <dl className="settings__row settings__fact">
      <dt>{t("discord.bot")}</dt>
      <dd className={state === "refused" ? "bad" : undefined}>
        <span role="status">{t(`discord.state.${state}`)}</span>
      </dd>
    </dl>
  );
}
