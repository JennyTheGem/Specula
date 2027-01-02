import { useEffect, useLayoutEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams } from "react-router";

import { versionChange } from "../../../shared/minecraftVersions.ts";
import { isStopped } from "../actions";
import { ApiError, type Server, type ServerSettings as Settings, type SetupInfo } from "../api";
import { takesRequests } from "../api/discord";
import { isWaitHours, WAIT_LIMITS } from "../api/joinPage";
import { canBeOff } from "../api/game";
import { okDiscord } from "../api/statusPage";
import Accordion from "../components/beyond/primitives/accordion";
import { confirm } from "../components/beyond/primitives/dialog";
import Skeleton from "../components/beyond/primitives/skeleton";
import DiscordLine from "../components/discord/DiscordLine";
import { useDiscord } from "../components/discord/useDiscord";
import Failed from "../components/Failed";
import GeneralSettings, { LimitFields } from "../components/GeneralSettings";
import Loading, { LoadingFields } from "../components/Loading";
import RestartNotice from "../components/RestartNotice";
import SaveBar from "../components/SaveBar";
import ServerPage from "../components/ServerPage";
import AnnounceSection from "../components/settings/AnnounceSection";
import BackupsSection from "../components/settings/BackupsSection";
import { gameErrors } from "../components/settings/gameErrors";
import GameSection from "../components/settings/GameSection";
import JoinPageSection from "../components/settings/JoinPageSection";
import MaintenanceSection from "../components/settings/MaintenanceSection";
import MapPageSection from "../components/settings/MapPageSection";
import PageFold from "../components/settings/PageFold";
import RemoveSection from "../components/settings/RemoveSection";
import ReportPageSection from "../components/settings/ReportPageSection";
import RulesSection from "../components/settings/RulesSection";
import ScheduleSection from "../components/settings/ScheduleSection";
import SettingsTabs from "../components/settings/SettingsTabs";
import StatusPageSection from "../components/settings/StatusPageSection";
import { areJobs, plansBackups } from "../schedule";
import { isAddress, isKeep, KEEP_LIMITS, nameProblem } from "../serverRules";
import { useSavedSettings, useSettingsDraft } from "../settingsDraft";
import { TABS, type Tab } from "../settingsTabs";
import { useCan, useStore } from "../store";
import { askSure } from "../sure";
import { useTitle } from "../useTitle";
import { canChangeTo } from "../versionPick";

const useTab = () => {
  const { tab = "" } = useParams();
  return { tab: TABS.find(({ path }) => path === tab) ?? TABS[0], known: TABS.some(({ path }) => path === tab) };
};

/** What a section that is not there yet is called, in a tab with others that are. */
const TITLES = { general: "settings.server.general", maintenance: "maintenance.title", game: "settings.server.minecraft", rules: "game.rules" } as const;

type FormProps = { server: Server; host: SetupInfo; saved: Settings; onSaved: (settings: Settings) => void };

function Form({ server, host, saved, onSaved }: FormProps) {
  const { t } = useTranslation();
  const { id } = server;
  const form = useRef<HTMLFormElement>(null);
  const { changes, changed, busy, edit, send, discard, valuesOf, holds } = useSettingsDraft(id, saved, onSaved);
  const navigate = useNavigate();
  const base = `/servers/${id}/settings`;
  const to = (path: Tab["path"]) => (path ? `${base}/${path}` : base);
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
  const [discards, setDiscards] = useState(0);
  // By a server that may not be seen here, so only the save tells. Until the name is changed.
  const [isTaken, setTaken] = useState(false);
  const [leaves, setLeaves] = useState(false);
  const servers = useStore((s) => s.servers);
  const overall = useCan()("manage");
  const { bot, hasBot } = useDiscord();
  // Until the bot is there nothing says it is missing.
  const whitelist = bot === undefined || takesRequests(bot, saved.discord);

  // No switch of theirs brings /whitelist back, only an overall admin does.
  const forOverall = !overall && !takesRequests(bot, { ...saved.discord, whitelist: true });
  const byLink = saved.join.links;
  // Without a public address no switch brings /whitelist.
  const noAddress = bot?.hasAddress === false;
  // One that is only switched off in the draft still shows them.
  const shows = saved.game?.showPlayers || valuesOf("game").showPlayers;
  // Which setting waits for the restart is not known here.
  const waits = server.restartNeeded && !isStopped(server);
  const listed = !canBeOff("showPlayers", server.version) ? "always" : shows ? "yes" : waits ? "untilRestart" : "no";
  const joinNote = whitelist ? (byLink ? "hintBoth" : "hint") : byLink ? "hintLinks" : noAddress || forOverall ? "onlyLinks" : bot ? "unused" : "noBot";

  const { name, address } = changes.general ?? {};
  const next = valuesOf("general");
  // The backend has only its memory and CPU so far.
  const onlyLimits = saved.general && saved.general.name === undefined;
  const moves = changes.general?.type !== undefined || changes.general?.version !== undefined;
  const wrongName = name === undefined ? undefined : isTaken ? "servers.nameTaken" : nameProblem(name, servers.filter((s) => s.id !== id));
  const now = useRef({ tab, name, leaves });
  useLayoutEffect(() => {
    now.current = { tab, name, leaves };
  });
  const errors: { [Section in keyof Settings]: { [Key in keyof Settings[Section]]?: string } } = {
    general: {
      name: wrongName && t(wrongName),
      address: address === undefined || isAddress(address) ? undefined : t("settings.server.addressError"),
      version: moves && !canChangeTo(host, server, saved.general, next) ? t("settings.server.versionGone") : undefined,
    },
    game: gameErrors(t, "game", changes.game),
    rules: gameErrors(t, "rules", changes.rules),
    maintenance: {},
    backups: { keep: changes.backups?.keep === undefined || isKeep(changes.backups.keep) ? undefined : t("game.range", KEEP_LIMITS) },
    schedule: { jobs: areJobs(changes.schedule?.jobs ?? []) ? undefined : t("setup.fix") },
    announce: {},
    join: { waitHours: changes.join?.waitHours === undefined || isWaitHours(changes.join.waitHours) ? undefined : t("game.range", WAIT_LIMITS) },
    status: { discord: changes.status?.discord === undefined || okDiscord(changes.status.discord) ? undefined : t("statusPage.inviteError") },
    map: {},
    report: {},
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

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy || !changed) return;
    const wrong = isWrong(tab) ? tab : TABS.find(isWrong);
    findsWrong.current = Boolean(wrong);
    setChecked([...TABS]);
    if (wrong) setOpenPages((now) => [...now, ...wrong.sections.filter(hasError)]);
    if (wrong) return void (wrong !== tab && navigate(to(wrong.path)));
    const { world } = server;
    const asks = moves && versionChange(world, next) === "ask";
    const fewer = changes.backups !== undefined && changes.backups.keep! < saved.backups.keep;
    const plans = plansBackups(changes.schedule?.jobs ?? [], saved.schedule?.jobs ?? []);
    const hints = [
      asks && (world === "unknown" ? t("settings.server.worldUnknown") : t("settings.server.changeToHint", { from: `${world?.type} ${world?.version}` })),
      asks && t("settings.server.changeToBackup"),
      fewer && t("settings.server.keepFewerHint"),
      (plans || (!asks && !fewer)) && t("settings.server.planBackupsHint"),
    ];
    const question = {
      title: asks ? t("settings.server.changeTo", { to: `${next.type} ${next.version}` }) : t(fewer ? "settings.server.keepFewer" : "settings.server.planBackups"),
      description: <span className="restoreQuestion">{hints.map((hint) => hint && <span key={hint}>{hint}</span>)}</span>,
      confirmLabel: t("accounts.save"),
    };
    // With the password in it when those need it, so there is never a second one.
    if (asks && !(await (fewer || plans ? askSure(question) : confirm({ ...question, cancelLabel: t("power.cancel") })))) return;
    const failed = (error: unknown) => {
      if (!(error instanceof ApiError && error.code === "taken")) return t("accounts.changeFailed");
      // Typed on while it was saved: the field has another name by now.
      const message = t("servers.nameTakenBy", { name });
      if (now.current.name !== name) return message;
      setTaken(true);
      findsWrong.current = true;
      if (now.current.tab.path) return void navigate(to(""));
      // The question whether to leave stands over the field.
      if (now.current.leaves) return message;
    };
    if (await send(question, failed)) setChecked([]);
  };

  const isChecked = (section: keyof Settings) => checked.some(({ sections }) => (sections as readonly string[]).includes(section));
  const part = <Section extends keyof Settings>(section: Section) => ({
    server,
    host,
    saved: saved[section],
    values: valuesOf(section),
    errors: isChecked(section) ? errors[section] : {},
    onChange: (patch: Partial<Settings[Section]>) => edit(section, patch),
  });
  const fold = (section: "join" | "status" | "map" | "report") => ({ value: section, changed: Boolean(changes[section]), wrong: isChecked(section) && hasError(section), missing: !saved[section] });
  // Hidden, not gone: a number that is half typed stays too.
  const at = (path: Tab["path"]) => ({ hidden: tab.path !== path });
  // The backend gets its sections one by one, and leaves out those it does not have.
  const missing = (...sections: (keyof Settings)[]) => {
    const gone = sections.filter((section) => !saved[section] || (section === "general" && onlyLimits));
    if (gone.length === 0) return null;
    // Below its memory and CPU it has to say what is missing.
    if (gone.length === sections.length && !(sections.includes("general") && onlyLimits))
      return (
        <div className="settingsNotice">
          <Failed trying={false} />
        </div>
      );
    return gone.map((section) => (
      <section key={section} className="settings" aria-labelledby={`settings-${section}`}>
        <h2 id={`settings-${section}`}>{t(section === "general" && onlyLimits ? "settings.server.generalRest" : TITLES[section as keyof typeof TITLES])}</h2>
        <Failed trying={false} />
      </section>
    ));
  };

  return (
    <form ref={form} className="settingsForm" onSubmit={save} noValidate>
      <SettingsTabs label={t("settings.server.tabs")} current={to(tab.path)} tabs={TABS.map((one) => ({ to: to(one.path), label: t(`settings.server.${one.label}`), changed: one.sections.some((section) => changes[section]), wrong: checked.includes(one) && isWrong(one) }))} />
      <div {...at("")}>
        {onlyLimits && (
          <div className="settings">
            <LimitFields {...part("general")} />
          </div>
        )}
        {saved.general && !onlyLimits && (
          <GeneralSettings
            {...part("general")}
            onChange={(patch) => {
              if (patch.name !== undefined) setTaken(false);
              edit("general", patch);
            }}
          />
        )}
        {missing("general", "maintenance")}
        {(!saved.general || onlyLimits) && !hasBot && (
          <div className="settings">
            <DiscordLine serverId={id} />
          </div>
        )}
        {saved.maintenance && <MaintenanceSection {...part("maintenance")} />}
        <RemoveSection server={server} />
      </div>
      <div {...at("minecraft")}>
        {saved.game && <GameSection {...part("game")} version={next.version ?? server.version} discards={discards} />}
        {missing("game", "rules")}
        {saved.rules && <RulesSection {...part("rules")} version={next.version ?? server.version} />}
      </div>
      <div {...at("backups")}>
        {missing("backups")}
        {saved.backups && <BackupsSection {...part("backups")} />}
      </div>
      <div {...at("schedule")}>
        {missing("schedule")}
        {saved.schedule && <ScheduleSection {...part("schedule")} />}
      </div>
      <div {...at("countdown")}>
        {missing("announce")}
        {saved.announce && <AnnounceSection {...part("announce")} />}
      </div>
      <div {...at("pages")}>
        <Accordion className="pageFolds" type="multiple" level={2} value={openPages} onValueChange={setOpenPages}>
          <PageFold {...fold("join")} title={t("joinPage.title")} note={t(`joinPage.${joinNote}`)}>
            <JoinPageSection {...part("join")} whitelist={whitelist} />
          </PageFold>
          <PageFold {...fold("status")} title={t("statusPage.title")} note={t(saved.status?.public ? "statusPage.isPublic" : "statusPage.isOff")}>
            <StatusPageSection {...part("status")} map={part("map").values} whitelist={whitelist} unused={noAddress ? "joinNoAddress" : forOverall ? "joinAsk" : bot ? "joinUnused" : "joinNoBot"} reportPage={part("report").values.public} listed={listed} />
          </PageFold>
          <PageFold {...fold("map")} title={t("mapPage.title")} note={t(saved.map?.public ? "statusPage.isPublic" : "mapPage.isPrivate")}>
            <MapPageSection {...part("map")} />
          </PageFold>
          <PageFold {...fold("report")} title={t("reportPage.title")} note={t(saved.report?.public ? "statusPage.isPublic" : "statusPage.isOff")}>
            <ReportPageSection {...part("report")} />
          </PageFold>
        </Accordion>
      </div>
      <SaveBar
        changed={changed}
        busy={busy}
        onDiscard={() => {
          discard();
          setDiscards((n) => n + 1);
          setChecked([]);
        }}
        base={base}
        holds={holds}
        onHeld={setLeaves}
      />
    </form>
  );
}

/** Their tabs start without a heading that shows. */
const UNTITLED: readonly Tab["path"][] = ["", "pages"];

/** The tabs and the fields of one, until its settings are there. */
function LoadingTab({ id }: { id: string }) {
  const { t } = useTranslation();
  const { tab } = useTab();
  const to = (path: Tab["path"]) => `/servers/${id}/settings${path && `/${path}`}`;
  return (
    <>
      <SettingsTabs label={t("settings.server.tabs")} current={to(tab.path)} tabs={TABS.map(({ path, label }) => ({ to: to(path), label: t(`settings.server.${label}`) }))} />
      <LoadingFields count={8} titled={!UNTITLED.includes(tab.path)} />
    </>
  );
}

function LoadingPage() {
  const { t } = useTranslation();
  const { id = "" } = useParams();
  useTitle(t("settings.server.title"));
  return (
    <Loading label={t("settings.server.loading")} className="settingsPage">
      <header className="pageHead">
        <div>
          <h1>{t("settings.server.title")}</h1>
          <p>
            <Skeleton shape="text" className="loadingNote" />
          </p>
        </div>
      </header>
      <LoadingTab id={id} />
    </Loading>
  );
}

function View({ server }: { server: Server }) {
  const { t } = useTranslation();
  const { id, name } = server;
  const { host, saved, setSaved, failed, again, trying } = useSavedSettings(id);
  const { tab, known } = useTab();
  useTitle(tab.path && t(`settings.server.${tab.label}`), t("settings.server.title"), name);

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
        {/* Also above the form, when what was saved elsewhere did not arrive. */}
        {failed && <Failed again={again} trying={trying} />}
      </div>
      {host && saved ? (
        <Form server={server} host={host} saved={saved} onSaved={setSaved} />
      ) : (
        !failed && (
          <Loading label={t("settings.server.loading")} className="settingsForm">
            <LoadingTab id={id} />
          </Loading>
        )
      )}
    </div>
  );
}

export default function ServerSettings() {
  return <ServerPage loading={<LoadingPage />}>{(server) => <View key={server.id} server={server} />}</ServerPage>;
}
