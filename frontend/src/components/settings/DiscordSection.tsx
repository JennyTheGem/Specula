import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { DiscordBot } from "../../api";
import { BOT_EVENTS, isIn } from "../../api/discord";
import Alert from "../beyond/primitives/alert";
import Button from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import Select from "../beyond/primitives/select";
import Skeleton from "../beyond/primitives/skeleton";
import type { SectionProps } from "../GeneralSettings";
import { SwitchField } from "./fields";

// No Discord server has this id.
const NONE = "none";

type Props = Pick<SectionProps<"discord">, "saved" | "values" | "onChange"> & {
  /** Null without a token, undefined until it is there. */
  bot: DiscordBot | null | undefined;
  failed: boolean;
};

/** Which Discord server a server belongs to, and what the bot does there. */
export default function DiscordSection({ saved, values, onChange, bot, failed }: Props) {
  const { t } = useTranslation();
  const { guild, whitelist, events, status } = values;

  const toBot = (text: string, link: string) => (
    <p className="settings__row settings__more">
      {text}{" "}
      <Button asChild tone="link" className="roomyLink">
        <Link to="/discord" state={{ toTitle: true }}>
          {link}
        </Link>
      </Button>
    </p>
  );

  const content = () => {
    if (bot === undefined) return failed ? <Alert tone="danger">{t("login.failed")}</Alert> : <Skeleton role="status" aria-hidden={false} aria-label={t("discord.loading")} />;
    if (bot === null) return toBot(t("discord.server.noBot"), t("discord.server.setUp"));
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
            <SwitchField label={t("discord.server.status")} hint={t("discord.server.statusHint")} value={status} onChange={(on) => onChange({ status: on })} />
          </>
        )}
      </>
    );
  };

  return (
    <>
      <section className="settings" aria-labelledby="settings-discord">
        <h2 id="settings-discord" className="sr-only">
          {t("discord.title")}
        </h2>
        {bot?.applicationId && (bot.state === "offline" || bot.state === "refused") && (
          <Alert tone="warning" action={<Button asChild size="sm" tone="secondary"><Link to="/discord" state={{ toTitle: true }}>{t("discord.server.toBot")}</Link></Button>}>
            {t("discord.server.down")}
          </Alert>
        )}
        {content()}
      </section>
      {isIn(bot, guild) && (
        <section className="settings" aria-labelledby="settings-discord-events">
          <h2 id="settings-discord-events">{t("discord.server.events")}</h2>
          {BOT_EVENTS.map((event) => (
            <SwitchField key={event} label={t(`discord.server.event.${event}`)} value={events[event]} onChange={(on) => onChange({ events: { ...events, [event]: on } })} />
          ))}
        </section>
      )}
    </>
  );
}
