import { useId, useLayoutEffect, useRef, type RefObject, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import type { DiscordBot, Server, ServerSettings } from "../api";
import Alert from "../components/beyond/primitives/alert";
import Skeleton from "../components/beyond/primitives/skeleton";
import BotDetails from "../components/discord/BotDetails";
import BotSetup from "../components/discord/BotSetup";
import Guilds from "../components/discord/Guilds";
import { useDiscord } from "../components/discord/useDiscord";
import SaveBar from "../components/SaveBar";
import ServerPage from "../components/ServerPage";
import DiscordSection from "../components/settings/DiscordSection";
import { useSavedSettings, useSettingsDraft } from "../settingsDraft";
import { useStore } from "../store";
import { useTitle } from "../useTitle";
import "../components/discord/discord.css";

const show = ({ current: title }: RefObject<HTMLElement | null>) => {
  title?.scrollIntoView();
  title?.focus({ preventScroll: true });
};

type PartsProps = { server: Server; bot: DiscordBot | null; saved: ServerSettings; onSaved: (settings: ServerSettings) => void };

function Parts({ server: { id, name }, bot, saved, onSaved }: PartsProps) {
  const { t } = useTranslation();
  const formId = useId();
  const serverTitle = useRef<HTMLHeadingElement>(null);
  const botTitle = useRef<HTMLHeadingElement>(null);
  const { changed, busy, edit, send, discard, valuesOf, holds } = useSettingsDraft(id, saved, onSaved);

  // The parts change places with the first token and without one, and what had the focus can be gone.
  const set = bot !== null;
  const before = useRef(set);
  useLayoutEffect(() => {
    if (before.current !== set && document.activeElement === document.body) show(botTitle);
    before.current = set;
  }, [set]);

  const save = (event: SubmitEvent) => {
    event.preventDefault();
    if (!busy && changed) void send();
  };

  const forServer = (
    <section key="server" className="discordPart" aria-labelledby={`${formId}-server`}>
      <h2 ref={serverTitle} id={`${formId}-server`} tabIndex={-1}>
        {t("discord.forOne", { name })}
      </h2>
      <form id={formId} className="settingsForm" onSubmit={save} noValidate>
        <DiscordSection saved={saved.discord} values={valuesOf("discord")} onChange={(patch) => edit("discord", patch)} bot={bot} onBot={() => show(botTitle)} />
      </form>
    </section>
  );
  const forAll = (
    <section key="bot" className="discordPart" aria-labelledby={`${formId}-bot`}>
      <h2 ref={botTitle} id={`${formId}-bot`} tabIndex={-1}>
        {t("discord.forAll")}
      </h2>
      <p>{t("discord.forAllHint")}</p>
      {bot ? (
        <>
          <BotDetails bot={bot} />
          {/* Before it was online once nobody knows them. */}
          {bot.applicationId !== null && <Guilds bot={bot} current={id} onCurrent={() => show(serverTitle)} />}
        </>
      ) : (
        <BotSetup />
      )}
    </section>
  );

  return (
    <>
      {/* Without a token nothing else works, so it comes first. */}
      <div>{bot ? [forServer, forAll] : [forAll, forServer]}</div>
      {/* What cannot be seen is not asked about. It comes back with a bot that was online. */}
      <SaveBar changed={changed && Boolean(bot?.applicationId)} busy={busy} onDiscard={discard} form={formId} base={`/servers/${id}/discord`} holds={holds} />
    </>
  );
}

function View({ server }: { server: Server }) {
  const { t } = useTranslation();
  const { saved, setSaved, failed } = useSavedSettings(server.id);
  const { bot, failed: botFailed } = useDiscord();
  const loaded = useStore((s) => s.loaded);
  const wrong = botFailed || (failed && !saved);
  useTitle(t("discord.title"), server.name);

  return (
    <div className="settingsPage">
      <header className="pageHead">
        <h1 tabIndex={-1}>{t("discord.title")}</h1>
      </header>
      {wrong && (
        <Alert className="loadingPage" tone="danger">
          {t("login.failed")}
        </Alert>
      )}
      {loaded && saved && bot !== undefined ? (
        <Parts server={server} bot={bot} saved={saved} onSaved={setSaved} />
      ) : (
        !wrong && <Skeleton className="loadingPage" role="status" aria-hidden={false} aria-label={t("discord.loading")} />
      )}
    </div>
  );
}

/** What the bot does for the open server, then the bot itself, one for the whole install. */
export default function Discord() {
  return <ServerPage>{(server) => <View key={server.id} server={server} />}</ServerPage>;
}
