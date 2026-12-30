import { useTranslation } from "react-i18next";

import type { DiscordBot } from "../../api";
import { BOT_EVENTS, inviteUrl, isIn } from "../../api/discord";
import Alert from "../beyond/primitives/alert";
import Button from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import Select from "../beyond/primitives/select";
import type { SectionProps } from "../GeneralSettings";
import { SwitchField } from "./fields";

// No Discord server has this id.
const NONE = "none";

type Props = Pick<SectionProps<"discord">, "saved" | "values" | "onChange"> & {
  /** Null without a token. */
  bot: DiscordBot | null;
  /** Leads to the bot's part of the page. */
  onBot: () => void;
};

/** Which Discord server a server belongs to, and what the bot does there. */
export default function DiscordSection({ saved, values, onChange, bot, onBot }: Props) {
  const { t } = useTranslation();
  const { guild, whitelist, report, ban, events, status } = values;

  const toBot = (text: string, link: string) => (
    <p className="settings__row settings__more">
      {text}{" "}
      <Button tone="link" className="roomyLink" onClick={onBot}>
        {link}
      </Button>
    </p>
  );

  const content = () => {
    if (bot === null) return <p className="settings__row settings__more">{t("discord.server.noBot")}</p>;
    if (bot.applicationId === null) return toBot(t("discord.server.neverOnline"), t("discord.server.toBot"));
    // The saved one stays to pick, also while another is.
    const gone = [guild, saved.guild].find((id) => id !== null && !isIn(bot, id));
    if (!bot.guilds.length && !gone) return toBot(t("discord.server.noGuilds"), t("discord.server.addBot"));
    const there = isIn(bot, guild);
    const options = [{ value: NONE, label: t("discord.server.none") }, ...bot.guilds.map(({ id, name }) => ({ value: id, label: name })), ...(gone ? [{ value: gone, label: t("discord.server.left") }] : [])];
    return (
      <>
        <Field label={t("discord.server.guild")} hint={t("discord.server.guildHint")} layout="inline">
          <Select value={guild ?? NONE} options={options} onValueChange={(next) => onChange({ guild: next === NONE ? null : next })} />
        </Field>
        {guild === null && toBot(t("discord.server.pick"), t("discord.server.addBot"))}
        {guild !== null && !there && toBot(t("discord.server.leftHint"), t("discord.server.addBot"))}
        {there && (
          <>
            <SwitchField label={t("discord.server.whitelist")} hint={t("discord.server.whitelistHint")} value={whitelist} onChange={(on) => onChange({ whitelist: on })} />
            <SwitchField label={t("discord.server.report")} hint={t("discord.server.reportHint")} value={report} onChange={(on) => onChange({ report: on })} />
            <SwitchField label={t("discord.server.ban")} hint={t("discord.server.banHint")} value={ban} onChange={(on) => onChange({ ban: on })} />
            {ban && !bot.guilds.find(({ id }) => id === guild)!.mayBan && (
              <p className="settings__row settings__more">
                {t("discord.server.mayNotBan")}{" "}
                <Button tone="link" className="roomyLink" href={inviteUrl(bot.applicationId, true)} external newTabLabel={t("statusPage.newTab")}>
                  {t("discord.server.giveBan")}
                </Button>
              </p>
            )}
            <SwitchField label={t("discord.server.status")} hint={t("discord.server.statusHint")} value={status} onChange={(on) => onChange({ status: on })} />
          </>
        )}
      </>
    );
  };

  return (
    <>
      <div className="settings">
        {bot?.applicationId && (bot.state === "offline" || bot.state === "refused") && (
          <Alert tone="warning" action={<Button size="sm" tone="secondary" onClick={onBot}>{t("discord.server.toBot")}</Button>}>
            {t("discord.server.down")}
          </Alert>
        )}
        {content()}
      </div>
      {isIn(bot, guild) && (
        <section className="settings" aria-labelledby="settings-discord-events">
          <h3 id="settings-discord-events">{t("discord.server.events")}</h3>
          {BOT_EVENTS.map((event) => (
            <SwitchField key={event} label={t(`discord.server.event.${event}`)} value={events[event]} onChange={(on) => onChange({ events: { ...events, [event]: on } })} />
          ))}
        </section>
      )}
    </>
  );
}
