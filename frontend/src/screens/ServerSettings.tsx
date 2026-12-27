import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { attempt } from "../actions";
import { api, type Server, type ServerSettings as Settings, type SettingsChanges, type SetupInfo } from "../api";
import Alert from "../components/beyond/primitives/alert";
import Skeleton from "../components/beyond/primitives/skeleton";
import { toast } from "../components/beyond/primitives/toast";
import GeneralSettings from "../components/GeneralSettings";
import RestartNotice from "../components/RestartNotice";
import SaveBar from "../components/SaveBar";
import ServerPage from "../components/ServerPage";
import { isAddress, nameProblem } from "../serverRules";
import { useStore } from "../store";
import { useTitle } from "../useTitle";

/** What differs from the saved values. */
function differing<T extends object>(values: Partial<T>, saved: T) {
  return Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== saved[key as keyof T])) as Partial<T>;
}

/** What gets sent: only the sections and fields that someone changed. */
function changesOf(draft: SettingsChanges, saved: Settings): SettingsChanges {
  const sections = (Object.keys(draft) as (keyof Settings)[]).map((section) => {
    const tidy = Object.entries(draft[section] ?? {}).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]);
    return [section, differing(Object.fromEntries(tidy), saved[section])] as const;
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
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const servers = useStore((s) => s.servers);

  const changes = changesOf(draft, saved);
  const changed = Object.keys(changes).length > 0;
  const { name, address } = changes.general ?? {};
  const wrongName = name === undefined ? undefined : nameProblem(name, servers.filter((s) => s.id !== id));
  const errors = {
    name: wrongName && t(wrongName),
    address: address === undefined || isAddress(address) ? undefined : t("settings.server.addressError"),
  };

  const edit = <Section extends keyof Settings>(section: Section, patch: Partial<Settings[Section]>) =>
    setDraft((now) => {
      const fields = { ...now[section], ...patch };
      // Back at the saved value is not a change. During a save that value is about to be another one.
      return { ...now, [section]: busy ? fields : differing<Settings[Section]>(fields, saved[section]) };
    });

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy || !changed) return;
    setChecked(true);
    if (Object.values(errors).some(Boolean)) return void requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
    setBusy(true);
    const sent = draft;
    const worked = await attempt(async () => onSaved(await api.saveSettings(id, changes)), { failed: t("accounts.changeFailed") });
    setBusy(false);
    if (!worked) return;
    // What was typed meanwhile stays.
    setDraft((now) => Object.fromEntries((Object.keys(now) as (keyof Settings)[]).map((section) => [section, differing<object>(now[section]!, sent[section] ?? {})])));
    setChecked(false);
    const waits = useStore.getState().servers.some((s) => s.id === id && s.restartNeeded);
    toast.success(t(waits ? "settings.server.savedWaits" : "settings.server.saved"));
  };

  return (
    <form ref={form} className="settingsForm" onSubmit={save} noValidate>
      <GeneralSettings server={server} host={host} saved={saved.general} values={{ ...saved.general, ...draft.general }} errors={checked ? errors : {}} onChange={(patch) => edit("general", patch)} />
      <SaveBar
        changed={changed}
        busy={busy}
        onDiscard={() => {
          setDraft({});
          setChecked(false);
        }}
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
  useTitle(t("settings.server.title"), name);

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
