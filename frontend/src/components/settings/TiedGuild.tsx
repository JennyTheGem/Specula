import { useId, useRef } from "react";
import { useTranslation } from "react-i18next";

import type { DiscordBot, ServerSettings } from "../../api";
import { sameNamed } from "../../api/discord";
import { useHandOn } from "../../useHandOn";
import Button from "../beyond/primitives/button";

type Props = {
  bot: DiscordBot;
  /** Its Discord server is never null here: without one there is nothing to end. */
  saved: ServerSettings["discord"];
  values: ServerSettings["discord"];
  /** While it saves nothing can be taken back. */
  busy: boolean;
  onChange: (patch: Partial<ServerSettings["discord"]>) => void;
};

const toTitle = (gone: HTMLElement) => gone.closest("section")?.querySelector<HTMLElement>("h2");

/** In place of the choice for who manages only some servers: the Discord server by name and a button that ends the connection, or takes that back until it is saved. */
export default function TiedGuild({ bot, saved, values, busy, onChange }: Props) {
  const { guild, channel, role, ban } = saved;
  const { t } = useTranslation();
  const textId = useId();
  const button = useRef<HTMLElement>(null);
  /** What was picked and not saved of what ends with the connection. All of it that is saved comes back by itself. */
  const picked = useRef<Partial<Pick<Props["saved"], "channel" | "role" | "ban">>>({});
  useHandOn(button, toTitle);
  const name = bot.guilds.find(({ id }) => id === guild)?.name;
  const isDouble = guild !== null && sameNamed(bot.guilds).has(guild);
  const tied = values.guild !== null;
  const press = () => {
    if (!tied) return onChange({ guild, channel, role, ...picked.current });
    picked.current = { ...(values.channel !== channel && { channel: values.channel }), ...(values.role !== role && { role: values.role }), ...(values.ban !== ban && { ban: values.ban }) };
    onChange({ guild: null, channel: null, role: null });
  };
  return (
    <div className="settings__row settings__remove tiedGuild">
      <div>
        <div className="settings__name">{t("discord.server.guild")}</div>
        <div id={textId} role="status">
          {tied ? <p className={name && "selectable"}>{name ?? t("discord.server.left")}</p> : <p>{name ? t("discord.server.untied", { name }) : t("discord.server.untiedLeft")}</p>}
          {isDouble && <p className="meta selectable">{t("discord.guildId", { id: guild })}</p>}
        </div>
        {tied && <p>{t("discord.server.guildFixedHint")}</p>}
      </div>
      <Button ref={button} tone="secondary" disabled={busy} aria-describedby={textId} onClick={press}>
        {t(tied ? "discord.server.untie" : "discord.server.keepTied")}
      </Button>
    </div>
  );
}
