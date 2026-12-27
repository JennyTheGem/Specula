import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams } from "react-router";

import { attempt } from "../actions";
import { api, type Server, type ServerSettings as Settings, type SettingsChanges, type SetupInfo } from "../api";
import { takesRequests } from "../api/discord";
import { okDiscord } from "../api/statusPage";
import Accordion from "../components/beyond/primitives/accordion";
import Alert from "../components/beyond/primitives/alert";
import Skeleton from "../components/beyond/primitives/skeleton";
import { toast } from "../components/beyond/primitives/toast";
import { useDiscord } from "../components/discord/useDiscord";
import GeneralSettings from "../components/GeneralSettings";
import RestartNotice from "../components/RestartNotice";
import SaveBar from "../components/SaveBar";
import ServerPage from "../components/ServerPage";
import AnnounceSection from "../components/settings/AnnounceSection";
import BackupsSection from "../components/settings/BackupsSection";
import DiscordSection from "../components/settings/DiscordSection";
import { gameErrors } from "../components/settings/gameErrors";
import GameSection from "../components/settings/GameSection";
import JoinPageSection from "../components/settings/JoinPageSection";
import MaintenanceSection from "../components/settings/MaintenanceSection";
import MapPageSection from "../components/settings/MapPageSection";
import PageFold from "../components/settings/PageFold";
import RemoveSection from "../components/settings/RemoveSection";
import RulesSection from "../components/settings/RulesSection";
import ScheduleSection from "../components/settings/ScheduleSection";
import SettingsTabs from "../components/settings/SettingsTabs";
import StatusPageSection from "../components/settings/StatusPageSection";
import { areJobs } from "../schedule";
import { differing, isAddress, isKeep, KEEP_LIMITS, nameProblem } from "../serverRules";
import { TABS, type Tab } from "../settingsTabs";
import { useStore } from "../store";
import { useTitle } from "../useTitle";

const useTab = () => {
  const { tab = "" } = useParams();
  return { tab: TABS.find(({ path }) => path === tab) ?? TABS[0], known: TABS.some(({ path }) => path === tab) };
};

// Spaces in front of a message centre it in Minecraft's list.
const tidied = (key: string, value: unknown) => (typeof value !== "string" ? value : key.startsWith("message") ? value.trimEnd() : value.trim());

/** What gets sent: only the sections and fields that someone changed. */
function changesOf(draft: SettingsChanges, saved: Settings): SettingsChanges {
  const sections = (Object.keys(draft) as (keyof Settings)[]).map((section) => {
    const tidy = Object.entries(draft[section] ?? {}).map(([key, value]) => [key, tidied(key, value)]);
    return [section, differing<object>(Object.fromEntries(tidy), saved[section])] as const;
  });
  return Object.fromEntries(sections.filter(([, fields]) => Object.keys(fields).length > 0));
}

type FormProps = { server: Server; host: SetupInfo; saved: Settings; onSaved: (settings: Settings) => void };

function Form({ server, host, saved, onSaved }: FormProps) {
  const { t } = useTranslation();
  const { id } = server;
  const form = useRef<HTMLFormElement>(null);
  // Only what someone changed. Everything else follows the saved values.
  const [draft, setDraft] = useState<SettingsChanges>({});
  const navigate = useNavigate();
  const base = `/servers/${id}/settings`;
  const { tab } = useTab();
  const [seen, setSeen] = useState(tab);
  // The tabs that show what is wrong: once they are left, or all of them after a try to save.
  const [checked, setChecked] = useState<readonly Tab[]>([]);
  if (seen !== tab) {
    setSeen(tab);
    setChecked([...checked, seen]);
  }
  const [openPages, setOpenPages] = useState<string[]>([]);
  const findsWrong = useRef(false);
  const [busy, setBusy] = useState(false);
  const servers = useStore((s) => s.servers);
  const { bot, failed: botFailed } = useDiscord();
  // Until the bot is there nothing says it is missing.
  const whitelist = bot === undefined || takesRequests(bot, saved.discord);

  const changes = changesOf(draft, saved);
  const changed = Object.keys(changes).length > 0;
  const { name, address } = changes.general ?? {};
  const wrongName = name === undefined ? undefined : nameProblem(name, servers.filter((s) => s.id !== id));
  const errors: { [Section in keyof Settings]: { [Key in keyof Settings[Section]]?: string } } = {
    general: {
      name: wrongName && t(wrongName),
      address: address === undefined || isAddress(address) ? undefined : t("settings.server.addressError"),
    },
    game: gameErrors(t, "game", changes.game),
    rules: gameErrors(t, "rules", changes.rules),
    backups: { keep: changes.backups?.keep === undefined || isKeep(changes.backups.keep) ? undefined : t("game.range", KEEP_LIMITS) },
    schedule: { jobs: areJobs(changes.schedule?.jobs ?? []) ? undefined : t("setup.fix") },
    announce: {},
    join: {},
    status: { discord: changes.status?.discord === undefined || okDiscord(changes.status.discord) ? undefined : t("statusPage.inviteError") },
    map: {},
    discord: {},
  };
  const hasError = (section: keyof Settings) => Object.values(errors[section]).some(Boolean);
  const isWrong = ({ sections }: Tab) => sections.some(hasError);

  // The wrong field's tab or fold may have to open first. A file that did not work never holds up a save.
  useEffect(() => {
    const field = findsWrong.current && [...(form.current?.querySelectorAll<HTMLElement>("[aria-invalid=true]:not(.beyFileBtn *), [data-invalid] button:not(.beyFileBtn *)") ?? [])].find((one) => !one.closest("[hidden]"));
    if (!field) return;
    findsWrong.current = false;
    const fold = field.closest<HTMLElement>(".beyAccordion__panel");
    // Before the fold is all the way open, the page would scroll to the wrong place.
    const show = () => void (fold?.style.overflow === "hidden" && fold.isConnected ? requestAnimationFrame(show) : field.focus());
    requestAnimationFrame(show);
  });

  const edit = <Section extends keyof Settings>(section: Section, patch: Partial<Settings[Section]>) =>
    setDraft((now) => {
      const fields = { ...now[section], ...patch };
      // Back at the saved value is not a change. During a save that value is about to be another one.
      return { ...now, [section]: busy ? fields : differing<Settings[Section]>(fields, saved[section]) };
    });

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy || !changed) return;
    const wrong = isWrong(tab) ? tab : TABS.find(isWrong);
    findsWrong.current = Boolean(wrong);
    setChecked([...TABS]);
    if (wrong) setOpenPages((now) => [...now, ...wrong.sections.filter(hasError)]);
    if (wrong) return void (wrong !== tab && navigate(`${base}/${wrong.path}`));
    setBusy(true);
    const sent = draft;
    const worked = await attempt(async () => onSaved(await api.saveSettings(id, changes)), {
      failed: t("accounts.changeFailed"),
      question: { title: t("settings.server.keepFewer"), description: t("settings.server.keepHint"), confirmLabel: t("accounts.save") },
    });
    setBusy(false);
    if (!worked) return;
    // What was typed meanwhile stays.
    setDraft((now) => Object.fromEntries((Object.keys(now) as (keyof Settings)[]).map((section) => [section, differing<object>(now[section]!, sent[section] ?? {})])));
    setChecked([]);
    const waits = useStore.getState().servers.some((s) => s.id === id && s.restartNeeded);
    toast.success(t(waits ? "settings.server.savedWaits" : "settings.server.saved"));
  };

  const isChecked = (section: keyof Settings) => checked.some(({ sections }) => (sections as readonly string[]).includes(section));
  const part = <Section extends keyof Settings>(section: Section) => ({
    server,
    host,
    saved: saved[section],
    values: { ...saved[section], ...draft[section] },
    errors: isChecked(section) ? errors[section] : {},
    onChange: (patch: Partial<Settings[Section]>) => edit(section, patch),
  });
  const fold = (section: "join" | "status" | "map") => ({ value: section, changed: Boolean(changes[section]), wrong: isChecked(section) && hasError(section) });
  // Hidden, not gone: a number that is half typed stays too.
  const at = (path: Tab["path"]) => ({ hidden: tab.path !== path });

  return (
    <form ref={form} className="settingsForm" onSubmit={save} noValidate>
      <SettingsTabs base={base} current={tab.path} tabs={TABS.map((one) => ({ path: one.path, label: t(`settings.server.${one.label}`), changed: one.sections.some((section) => changes[section]), wrong: checked.includes(one) && isWrong(one) }))} />
      <div {...at("")}>
        <GeneralSettings {...part("general")} />
        <MaintenanceSection server={server} />
        <RemoveSection server={server} />
      </div>
      <div {...at("minecraft")}>
        <GameSection {...part("game")} />
        <RulesSection {...part("rules")} />
      </div>
      <div {...at("backups")}>
        <BackupsSection {...part("backups")} />
      </div>
      <div {...at("schedule")}>
        <ScheduleSection {...part("schedule")} />
      </div>
      <div {...at("countdown")}>
        <AnnounceSection {...part("announce")} />
      </div>
      <div {...at("discord")}>
        <DiscordSection {...part("discord")} bot={bot} failed={botFailed} />
      </div>
      <div {...at("pages")}>
        <Accordion className="pageFolds" type="multiple" level={2} value={openPages} onValueChange={setOpenPages}>
          <PageFold {...fold("join")} title={t("joinPage.title")} note={t(whitelist ? "joinPage.hint" : "joinPage.unused")}>
            <JoinPageSection {...part("join")} />
          </PageFold>
          <PageFold {...fold("status")} title={t("statusPage.title")} note={t(saved.status.public ? "statusPage.isPublic" : "statusPage.isOff")}>
            <StatusPageSection {...part("status")} whitelist={whitelist} />
          </PageFold>
          <PageFold {...fold("map")} title={t("mapPage.title")} note={t(saved.map.public ? "statusPage.isPublic" : "mapPage.isPrivate")}>
            <MapPageSection {...part("map")} />
          </PageFold>
        </Accordion>
      </div>
      <SaveBar
        changed={changed}
        busy={busy}
        onDiscard={() => {
          setDraft({});
          setChecked([]);
        }}
        base={base}
        holds={() => useStore.getState().servers.some((s) => s.id === id)}
      />
    </form>
  );
}

function View({ server }: { server: Server }) {
  const { t } = useTranslation();
  const { id, name } = server;
  const [host, setHost] = useState<SetupInfo | null>(null);
  const [saved, setSaved] = useState<Settings | null>(null);
  const [failed, setFailed] = useState(false);
  const settingsChanged = useStore((s) => s.settingsChanged);
  const { tab, known } = useTab();
  useTitle(tab.path && t(`settings.server.${tab.label}`), t("settings.server.title"), name);

  useEffect(() => {
    let current = true;
    Promise.all([api.setupInfo(), api.settings(id)]).then(
      ([info, settings]) => {
        if (!current) return;
        setHost(info);
        setSaved(settings);
        setFailed(false);
      },
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [id, settingsChanged]);

  return (
    <div className="settingsPage">
      {!known && <Navigate to={`/servers/${id}/settings`} replace />}
      <header className="pageHead">
        <div>
          <h1 tabIndex={-1}>{t("settings.server.title")}</h1>
          <p>{name}</p>
        </div>
      </header>
      <div className="settingsNotice">
        <RestartNotice server={server} />
      </div>
      {host && saved ? (
        <Form server={server} host={host} saved={saved} onSaved={setSaved} />
      ) : failed ? (
        <Alert className="loadingPage" tone="danger">
          {t("login.failed")}
        </Alert>
      ) : (
        <Skeleton className="loadingPage" role="status" aria-hidden={false} aria-label={t("settings.server.loading")} />
      )}
    </div>
  );
}

export default function ServerSettings() {
  return <ServerPage>{(server) => <View key={server.id} server={server} />}</ServerPage>;
}
