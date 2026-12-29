import { useTranslation } from "react-i18next";

import type { Server, ServerSettings, ServerType, SetupInfo } from "../api";
import { useStore } from "../store";
import BackupButton from "./BackupButton";
import Alert from "./beyond/primitives/alert";
import { Switch } from "./beyond/primitives/button";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import Select from "./beyond/primitives/select";
import DiscordLine from "./discord/DiscordLine";
import { useDiscord } from "./discord/useDiscord";
import { MemoryField } from "./ServerFields";
import AccentField from "./settings/AccentField";

export type SectionProps<Section extends keyof ServerSettings> = {
  server: Server;
  host: SetupInfo;
  saved: ServerSettings[Section];
  /** The saved values with the changes on top. */
  values: ServerSettings[Section];
  errors: { [Key in keyof ServerSettings[Section]]?: string };
  onChange: (patch: Partial<ServerSettings[Section]>) => void;
};

export default function GeneralSettings({ server, host, saved, values, errors, onChange }: SectionProps<"general">) {
  const { t } = useTranslation();
  const servers = useStore((s) => s.servers);
  const { hasBot } = useDiscord();
  // An old version can be off the list by now.
  const versions = [...new Set([...host.versions, saved.version])];
  const cores = Array.from({ length: host.hostCores }, (_, i) => i + 1);

  return (
    <section className="settings" aria-labelledby="settings-general">
      <h2 id="settings-general" className="sr-only">{t("settings.server.general")}</h2>
      <Field label={t("setup.serverName")} error={errors.name} layout="inline">
        <Input value={values.name} maxLength={32} autoComplete="off" onChange={(e) => onChange({ name: e.target.value })} />
      </Field>
      <AccentField value={values.accent} onChange={(accent) => onChange({ accent })} />
      <Field label={t("overview.address")} hint={t("settings.server.addressHint")} error={errors.address} layout="inline">
        <Input value={values.address} maxLength={255} inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => onChange({ address: e.target.value })} />
      </Field>
      <Field label={t("servers.type")} layout="inline">
        <Select value={values.type} options={host.types.map((value) => ({ value, label: value }))} onValueChange={(type) => onChange({ type: type as ServerType })} />
      </Field>
      <Field label={t("setup.version")} layout="inline">
        <Select value={values.version} options={versions.map((value) => ({ value, label: value }))} onValueChange={(version) => onChange({ version })} />
      </Field>
      <Alert tone="warning" open={values.version !== saved.version} action={<BackupButton server={server} />}>
        {t("settings.server.versionWarning")}
      </Alert>
      <MemoryField host={host} value={values.memory} others={servers.reduce((sum, s) => sum + (s.id === server.id ? 0 : s.memory.limit), 0)} layout="inline" onChange={(memory) => onChange({ memory })} />
      <Field label={t("settings.server.cpu")} layout="inline">
        <Select
          value={String(values.cpu)}
          options={[{ value: "null", label: t("settings.server.cpuAll") }, ...cores.map((count) => ({ value: String(count), label: t("settings.server.cores", { count }) }))]}
          onValueChange={(cpu) => onChange({ cpu: cpu === "null" ? null : Number(cpu) })}
        />
      </Field>
      <Field label={t("overview.autoRestart")} layout="inline">
        <Switch checked={values.restartAfterCrash} onCheckedChange={(restartAfterCrash) => onChange({ restartAfterCrash })} />
      </Field>
      {!hasBot && <DiscordLine serverId={server.id} />}
    </section>
  );
}
