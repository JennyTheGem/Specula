import { useTranslation } from "react-i18next";

import type { Server, ServerSettings, ServerType, SetupInfo } from "../api";
import { compareVersions, versionChange } from "../../../shared/minecraftVersions.ts";
import { useCan, useStore } from "../store";
import { isUnsafe, useVersionPick, versionFor, versionsOf } from "../versionPick";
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

/** Memory and CPU. Only overall admins change them. */
export function LimitFields({ server, host, saved, values, onChange }: SectionProps<"general">) {
  const { t } = useTranslation();
  const servers = useStore((s) => s.servers);
  const overall = useCan()("manage");
  // More can be saved than there are: it was another machine.
  const cores = [...new Set([...Array.from({ length: host.hostCores }, (_, i) => i + 1), ...(saved.cpu === null ? [] : [saved.cpu])])];
  if (!overall) return <p className="settings__row settings__more">{saved.cpu === null ? t("settings.server.limitsAllCores", { memory: saved.memory }) : t("settings.server.limits", { memory: saved.memory, count: saved.cpu })}</p>;
  return (
    <>
      <MemoryField host={host} value={values.memory} others={servers.reduce((sum, s) => sum + (s.id === server.id ? 0 : s.memory.saved), 0)} layout="inline" onChange={(memory) => onChange({ memory })} />
      <Field label={t("settings.server.cpu")} layout="inline">
        <Select
          value={String(values.cpu)}
          options={[{ value: "null", label: t("settings.server.cpuAll") }, ...cores.map((count) => ({ value: String(count), label: t("settings.server.cores", { count }) }))]}
          onValueChange={(cpu) => onChange({ cpu: cpu === "null" ? null : Number(cpu) })}
        />
      </Field>
    </>
  );
}

export default function GeneralSettings(props: SectionProps<"general">) {
  const { server, host, saved, values, errors, onChange } = props;
  const { t } = useTranslation();
  const { hasBot } = useDiscord();
  const { follow, forget, note } = useVersionPick(values);
  const listed = (type: ServerType) => versionsOf(host, type, saved, server);
  const types = [...new Set([...host.types, server.type, saved.type])];
  // It can have run on something else than what is saved.
  const { world } = server;
  const ran = world === "unknown" ? null : world;
  const changed = values.type !== saved.type || values.version !== saved.version;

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
        <Select
          value={values.type}
          options={types.map((type) => {
            const none = versionFor(listed(type), values.version, ran?.version) === undefined;
            return { value: type, label: type, disabled: none, hint: none ? t("settings.server.typeTooOld", { version: ran?.version }) : undefined };
          })}
          onValueChange={(picked) => {
            const type = picked as ServerType;
            const version = follow(type, listed(type), ran?.version);
            if (version !== undefined) onChange({ type, version });
          }}
        />
      </Field>
      <Field label={t("setup.version")} hint={<span role="status">{note(t)}</span>} error={errors.version} layout="inline">
        <Select
          value={values.version}
          options={listed(values.type).map((version) => {
            const older = versionChange(world, { type: values.type, version }) === "older";
            return { value: version, label: version, disabled: older, hint: older ? t("settings.server.versionOlder") : isUnsafe(version) ? t("setup.versionUnsafe") : undefined };
          })}
          onValueChange={(version) => {
            forget();
            onChange({ version });
          }}
        />
      </Field>
      <Alert tone="warning" open={changed && versionChange(world, values) === "ask"} action={<BackupButton server={server} />}>
        {[
          world === "unknown" && t("settings.server.worldUnknown"),
          ran && compareVersions(values.version, ran.version) > 0 && t("settings.server.versionWarning"),
          ran && values.type !== ran.type && t("settings.server.typeWarning"),
          t("settings.server.backUpFirst"),
        ]
          .filter(Boolean)
          .join(" ")}
      </Alert>
      <LimitFields {...props} />
      <Field label={t("overview.autoRestart")} hint={t("overview.autoRestartHint")} layout="inline">
        <Switch checked={values.restartAfterCrash} onCheckedChange={(restartAfterCrash) => onChange({ restartAfterCrash })} />
      </Field>
      {!hasBot && <DiscordLine serverId={server.id} />}
    </section>
  );
}
