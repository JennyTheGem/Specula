import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { DiscordBot } from "../../api";
import { BOT_EVENTS, channelIn, extraRights, inviteUrl, isIn, keptIn, mayBanThere, roleIn, roleProblem, sameNamed } from "../../api/discord";
import { useAccount, useCan } from "../../store";
import Alert from "../beyond/primitives/alert";
import Button from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import Select from "../beyond/primitives/select";
import type { SectionProps } from "../GeneralSettings";
import { SwitchField } from "./fields";
import TiedGuild from "./TiedGuild";

// No Discord server, channel or role has this id.
const NONE = "none";
const PICKS = ["channel", "role"] as const;

type Props = Pick<SectionProps<"discord">, "saved" | "values" | "onChange"> & {
  serverId: string;
  /** Null without a token. */
  bot: DiscordBot | null;
  /** While it saves. */
  busy?: boolean;
  /** Leads to the bot's part of the page. */
  onBot: () => void;
};

/** What goes with the focus, or with its list open, leaves it to the switch above. */
function handBack(here: Element) {
  if (!here.contains(document.activeElement) && !here.querySelector("[aria-expanded=true]")) return;
  let row = here.previousElementSibling;
  while (row && !row.querySelector("[role=switch]")) row = row.previousElementSibling;
  row?.querySelector<HTMLElement>("[role=switch]")!.focus({ preventScroll: true });
}
// One function for good, or React runs it on every render.
const handsBack = (here: HTMLElement | null) => () => handBack(here!);

/** Stands below its switch and goes once the bot has the right. Whoever comes back from that link then keeps the focus, on the switch. */
function MissingRight({ text, link, href }: { text: string; link: string; href: string }) {
  const { t } = useTranslation();
  const row = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const here = row.current!;
    return () => handBack(here);
  }, []);
  return (
    <p ref={row} className="settings__row settings__more">
      {text}{" "}
      <Button tone="link" className="roomyLink" href={href} external newTabLabel={t("statusPage.newTab")}>
        {link}
      </Button>
    </p>
  );
}

/** Which Discord server a server belongs to, and what the bot does there. */
export default function DiscordSection({ serverId, saved, values, onChange, bot, busy = false, onBot }: Props) {
  const { t } = useTranslation();
  // Only they pick a Discord server and have the bot's part of the page.
  const overall = useCan()("manage");
  const account = useAccount();
  const { guild, whitelist, report, giveRole, events, status } = values;
  const kept = keptIn(guild, saved);
  const found = { channel: channelIn(bot, values), role: roleIn(bot, values) };
  // Picked here and not saved, and the shown Discord server has no such channel or role, or roles are off: Save would hold a change nobody sees.
  const lost = PICKS.filter((pick) => values[pick] !== kept[pick] && ((values[pick] !== null && !found[pick]) || (pick === "role" && !giveRole)));
  const [channel, role] = PICKS.map((pick) => (lost.includes(pick) ? kept : values)[pick]);
  // Switched on here for the Discord server that was shown then, and not for one that someone else saved meanwhile. Who may only switch it off takes that back only until it is saved.
  const [banFor, setBanFor] = useState(guild);
  const mayBan = account !== null && mayBanThere(account, serverId, true, saved.ban);
  const lostBan = values.ban && !kept.ban && (banFor !== guild || !mayBan);
  const ban = values.ban && !lostBan;
  useEffect(() => {
    if (lost.length || lostBan) onChange({ ...Object.fromEntries(lost.map((pick) => [pick, kept[pick]])), ...(lostBan && { ban: false }) });
  });
  // The switch is off for good when someone else turned it off.
  useLayoutEffect(() => {
    const row = !mayBan && document.activeElement?.matches("[role=switch]:disabled") && document.activeElement.closest(".settings > *");
    if (row) handBack(row);
  }, [mayBan]);

  const here = bot?.guilds.find(({ id }) => id === guild);
  const problem = roleProblem(bot, { guild, role });
  const toBot = (text: string, link: string) => (
    <p className="settings__row settings__more">
      {text}{" "}
      <Button tone="link" className="roomyLink" onClick={onBot}>
        {link}
      </Button>
    </p>
  );

  const line = (text: string) => <p className="settings__row settings__more">{text}</p>;
  const toDiscord = (text: string, link: string) => (overall ? <MissingRight text={text} link={link} href={inviteUrl(bot!.applicationId!, extraRights(here!, values))} /> : line(`${text} ${t("discord.server.askRight")}`));

  const roles = () => {
    // The saved one stays to pick, also while another is.
    const gone = guild === saved.guild && !roleIn(bot, saved) ? saved.role : null;
    return [
      { value: NONE, label: t("discord.server.ownRole") },
      ...(gone ? [{ value: gone, label: t("discord.server.channelLeft") }] : []),
      ...here!.roles.map(({ id, name, canGive, power }) => ({
        value: id,
        label: `@${name}`,
        disabled: power && id !== saved.role,
        hint: power ? t("discord.server.roleHasPower") : canGive ? undefined : t("discord.server.roleIsHigh"),
      })),
    ];
  };

  const picker = () => {
    if (bot === null) return line(t("discord.server.noBot"));
    if (bot.applicationId === null) return toBot(t("discord.server.neverOnline"), t("discord.server.toBot"));
    // The saved one stays to pick, also while another is.
    const gone = [guild, saved.guild].find((id) => id !== null && !isIn(bot, id));
    if (!bot.guilds.length && !gone) return toBot(t("discord.server.noGuilds"), t("discord.server.addBot"));
    const doubles = sameNamed(bot.guilds);
    const idLine = (id: string | null) => (id !== null && doubles.has(id) ? t("discord.guildId", { id }) : undefined);
    const options = [{ value: NONE, label: t("discord.server.none") }, ...bot.guilds.map(({ id, name }) => ({ value: id, label: name, hint: idLine(id) })), ...(gone ? [{ value: gone, label: t("discord.server.left") }] : [])];
    return (
      <>
        <Field label={t("discord.server.guild")} hint={[idLine(guild), t("discord.server.guildHint")].filter(Boolean).join(". ")} layout="inline">
          <Select
            value={guild ?? NONE}
            options={options}
            onValueChange={(next) => {
              const to = next === NONE ? null : next;
              const { channel, role, ban } = keptIn(to, saved);
              onChange({ guild: to, channel, role, ban });
            }}
          />
        </Field>
        {guild === null && toBot(t(bot.hasAddress ? "discord.server.pick" : "discord.server.pickNoAddress"), t("discord.server.addBot"))}
        {guild !== null && !here && toBot(t("discord.server.leftHint"), t("discord.server.addBot"))}
      </>
    );
  };

  /** The same for who manages only some servers. */
  const tie = () => {
    if (bot === null) return line(t("discord.server.askBot"));
    if (bot.applicationId === null) return line(t("discord.server.askOnline"));
    if (saved.guild === null) return line(t("discord.server.askTie"));
    return (
      <>
        <TiedGuild bot={bot} saved={saved} values={values} busy={busy} onChange={onChange} />
        {guild !== null && !here && line(t("discord.server.askLeft"))}
      </>
    );
  };

  const switches = here && (
    <>
      <SwitchField label={t("discord.server.whitelist")} hint={t("discord.server.whitelistHint")} value={whitelist} onChange={(on) => onChange({ whitelist: on })} />
      {whitelist && !bot!.hasAddress && line(t("discord.server.noAddress"))}
      <SwitchField label={t("discord.server.report")} hint={t("discord.server.reportHint")} value={report} onChange={(on) => onChange({ report: on })} />
      <SwitchField
        label={t("discord.server.ban")}
        hint={[t("discord.server.banHint"), ...(mayBan && (overall || ban) ? [] : [t(mayBan ? "discord.server.banAgain" : "discord.server.askBan")])].join(" ")}
        value={ban}
        disabled={!mayBan}
        onChange={(on) => {
          setBanFor(guild);
          onChange({ ban: on });
        }}
      />
      {ban && !here.mayBan && toDiscord(t("discord.server.mayNotBan"), t("discord.server.giveBan"))}
      <SwitchField label={t("discord.server.giveRole")} hint={t("discord.server.giveRoleHint")} value={giveRole} onChange={(on) => onChange({ giveRole: on })} />
      {giveRole && (
        <>
          {!here.mayGiveRoles && toDiscord(t("discord.server.mayNotGiveRoles"), t("discord.server.allowRoles"))}
          <Field ref={handsBack} label={t("discord.server.role")} hint={t(role === null ? "discord.server.ownRoleHint" : "discord.server.roleHint")} layout="inline">
            <Select value={role ?? NONE} options={roles()} onValueChange={(next) => onChange({ role: next === NONE ? null : next })} />
          </Field>
          {problem && <Alert tone="warning">{t(`discord.server.roleProblem.${problem}`)}</Alert>}
        </>
      )}
      <SwitchField label={t("discord.server.status")} hint={t("discord.server.statusHint")} value={status} onChange={(on) => onChange({ status: on })} />
    </>
  );

  const picked = channelIn(bot, { guild, channel });
  const channels = () => {
    const there = bot?.guilds.find(({ id }) => id === guild)?.channels ?? [];
    const categories = [null, ...there.map(({ category }) => category)];
    // The saved one stays to pick, also while another is.
    const gone = guild === saved.guild && !channelIn(bot, saved) ? saved.channel : null;
    return [
      { value: NONE, label: t("discord.server.ownChannel") },
      ...(gone ? [{ value: gone, label: t("discord.server.channelLeft") }] : []),
      ...there.toSorted((a, b) => categories.indexOf(a.category) - categories.indexOf(b.category)).map(({ id, name, category }) => ({ value: id, label: `#${name}`, group: category ?? undefined })),
    ];
  };

  return (
    <>
      <div className="settings">
        {bot?.applicationId && (bot.state === "offline" || bot.state === "refused") && (
          <Alert tone="warning" action={overall && <Button size="sm" tone="secondary" onClick={onBot}>{t("discord.server.toBot")}</Button>}>
            {t("discord.server.down")}
          </Alert>
        )}
        {overall ? picker() : tie()}
        {switches}
      </div>
      {here && (
        <section className="settings" aria-labelledby="settings-discord-events">
          <h3 id="settings-discord-events">{t("discord.server.events")}</h3>
          <Field label={t("discord.server.channel")} hint={t(channel === null ? "discord.server.ownChannelHint" : "discord.server.channelHint")} layout="inline">
            <Select value={channel ?? NONE} options={channels()} onValueChange={(next) => onChange({ channel: next === NONE ? null : next })} />
          </Field>
          {channel !== null && (!picked || picked.open) && <Alert tone="warning">{t(!picked ? "discord.server.channelGone" : events.crashed ? "discord.server.channelOpenCrash" : "discord.server.channelOpen")}</Alert>}
          {BOT_EVENTS.map((event) => (
            <SwitchField key={event} label={t(`discord.server.event.${event}`)} value={events[event]} onChange={(on) => onChange({ events: { ...events, [event]: on } })} />
          ))}
        </section>
      )}
    </>
  );
}
