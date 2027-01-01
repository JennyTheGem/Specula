import { useId, useLayoutEffect, useRef, type RefObject, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import type { DiscordBot, Server, ServerSettings } from "../api";
import BotDetails from "../components/discord/BotDetails";
import BotSetup from "../components/discord/BotSetup";
import BotState from "../components/discord/BotState";
import Guilds from "../components/discord/Guilds";
import { useDiscord } from "../components/discord/useDiscord";
import Failed from "../components/Failed";
import Loading, { LoadingFields } from "../components/Loading";
import SaveBar from "../components/SaveBar";
import ServerPage from "../components/ServerPage";
import DiscordSection from "../components/settings/DiscordSection";
import { problemText } from "../problem";
import { useSavedSettings, useSettingsDraft } from "../settingsDraft";
import { useAccount, useCan, useStore } from "../store";
import { useTitle } from "../useTitle";
import "../components/discord/discord.css";

const show = ({ current: title }: RefObject<HTMLElement | null>) => {
  title?.scrollIntoView();
  title?.focus({ preventScroll: true });
};

type PartsProps = { server: Server; bot: DiscordBot | null; saved: ServerSettings; onSaved: (settings: ServerSettings) => void };

function Parts({ server: { id, name }, bot, saved, onSaved }: PartsProps) {
  const { t } = useTranslation();
  const overall = useCan()("manage");
  const mainOwner = useAccount()?.owner === true;
  const formId = useId();
  const serverTitle = useRef<HTMLHeadingElement>(null);
  const botTitle = useRef<HTMLHeadingElement>(null);
  const { changed, busy, edit, send, discard, valuesOf, holds } = useSettingsDraft(id, saved, onSaved);

  // The parts change places with the first token and without one, and what had the focus can be gone.
  const set = bot !== null;
  const before = useRef({ set, mainOwner });
  useLayoutEffect(() => {
    const was = before.current;
    before.current = { set, mainOwner };
    if (document.activeElement !== document.body) return;
    if (was.set !== set) show(overall ? botTitle : serverTitle);
    // Handed over: the token's field and buttons are gone.
    else if (was.mainOwner && !mainOwner) botTitle.current?.focus({ preventScroll: true });
  }, [set, overall, mainOwner]);

  const save = (event: SubmitEvent) => {
    event.preventDefault();
    if (!busy && changed) void send(undefined, (error) => problemText(error, t("accounts.changeFailed")));
  };

  const forServer = (
    <section key="server" className="discordPart" aria-labelledby={`${formId}-server`}>
      <h2 ref={serverTitle} id={`${formId}-server`} tabIndex={-1}>
        {t("discord.forOne", { name })}
      </h2>
      <form id={formId} className="settingsForm" onSubmit={save} noValidate>
        <DiscordSection serverId={id} saved={saved.discord} values={valuesOf("discord")} onChange={(patch) => edit("discord", patch)} bot={bot} busy={busy} onBot={() => show(botTitle)} />
      </form>
    </section>
  );
  // All that who manages only some servers sees of the bot.
  const state = bot && (
    <div key="bot" className="discordPart">
      <div className="settings">
        <BotState bot={bot} />
      </div>
    </div>
  );
  const forAll = (
    <section key="bot" className="discordPart" aria-labelledby={`${formId}-bot`}>
      <h2 ref={botTitle} id={`${formId}-bot`} tabIndex={-1}>
        {t("discord.forAll")}
      </h2>
      {(mainOwner || !bot) && <p>{t(mainOwner ? "discord.forAllHint" : "discord.server.askBot")}</p>}
      {bot ? (
        <>
          <BotDetails bot={bot} />
          {/* Before it was online once nobody knows them. */}
          {bot.applicationId !== null && <Guilds bot={bot} current={id} onCurrent={() => show(serverTitle)} />}
        </>
      ) : (
        mainOwner && <BotSetup />
      )}
    </section>
  );

  return (
    <>
      {/* Without a token nothing else works, so it comes first. */}
      <div>{!overall ? [forServer, state] : bot ? [forServer, forAll] : [forAll, forServer]}</div>
      {/* What cannot be seen is not asked about. It comes back with a bot that was online. */}
      <SaveBar changed={changed && Boolean(bot?.applicationId)} busy={busy} onDiscard={discard} form={formId} base={`/servers/${id}/discord`} holds={holds} />
    </>
  );
}

const LoadingParts = () => (
  <Loading label={useTranslation().t("discord.loading")}>
    <LoadingFields count={3} />
    <LoadingFields count={3} />
  </Loading>
);

/** Until the servers have arrived. */
function LoadingPage() {
  const { t } = useTranslation();
  useTitle(t("discord.title"));
  return (
    <div className="settingsPage">
      <header className="pageHead">
        <h1>{t("discord.title")}</h1>
      </header>
      <LoadingParts />
    </div>
  );
}

function View({ server }: { server: Server }) {
  const { t } = useTranslation();
  const { saved, setSaved, ...settings } = useSavedSettings(server.id);
  const { bot, ...discord } = useDiscord();
  const loaded = useStore((s) => s.loaded);
  const wrong = [settings, discord].filter(({ failed }) => failed);
  useTitle(t("discord.title"), server.name);

  return (
    <div className="settingsPage">
      <header className="pageHead">
        <h1 tabIndex={-1}>{t("discord.title")}</h1>
      </header>
      {wrong.length > 0 && (
        <div className="settingsNotice">
          <Failed again={wrong.some(({ again }) => again) ? () => wrong.forEach(({ again }) => again?.()) : undefined} trying={wrong.some(({ trying }) => trying)} />
        </div>
      )}
      {loaded && saved && bot !== undefined ? (
        <Parts server={server} bot={bot} saved={saved} onSaved={setSaved} />
      ) : (
        !wrong.length && <LoadingParts />
      )}
    </div>
  );
}

/** What the bot does for the open server, then the bot itself, one for the whole install. Overall admins see it and its invite, its token is the main owner's. */
export default function Discord() {
  return <ServerPage loading={<LoadingPage />}>{(server) => <View key={server.id} server={server} />}</ServerPage>;
}
