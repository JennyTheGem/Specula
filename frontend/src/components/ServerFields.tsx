import { useId, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { LEAST_MEMORY } from "../../../shared/newServer.ts";
import type { NewServer, ServerType, SetupInfo } from "../api";
import { isUnsafe, useVersionPick } from "../versionPick";
import Alert from "./beyond/primitives/alert";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import Select from "./beyond/primitives/select";
import Slider from "./beyond/primitives/slider";

type Props = {
  host: SetupInfo;
  value: NewServer;
  onChange: (value: NewServer) => void;
  nameError?: string;
  /** GB the other servers may use. */
  others?: number;
};

type MemoryProps = Pick<ComponentProps<typeof Field>, "layout"> & { host: SetupInfo; value: number; others: number; onChange: (gb: number) => void };

/** The memory limit, and a warning once all servers together leave too little for Specula and the system. */
export function MemoryField({ host, value, others, onChange, layout }: MemoryProps) {
  const { t } = useTranslation();
  const planned = value + others;
  // More can be saved than there is: it was another machine.
  const shown = (gb: number) => t("setup.gb", { value: value > host.hostMemory ? value : gb });
  return (
    <>
      <Field label={t("setup.memory")} hint={t("setup.total", { used: planned, total: host.hostMemory })} layout={layout}>
        <Slider value={value} min={LEAST_MEMORY} max={host.hostMemory} step={1} variant="classic" tone="accent" format={shown} onValueChange={onChange} />
      </Field>
      <Alert tone="warning" open={planned > host.serverMemory}>
        {t("setup.tooMuch")}
      </Alert>
    </>
  );
}

/** What a new server needs, in the setup and in the form that adds one. */
export default function ServerFields({ host, value, onChange, nameError, others = 0 }: Props) {
  const { t } = useTranslation();
  const edit = (patch: Partial<NewServer>) => onChange({ ...value, ...patch });
  const { follow, forget, note } = useVersionPick(value);
  const noteId = useId();
  return (
    <>
      <Field label={t("setup.serverName")} error={nameError}>
        <Input value={value.name} maxLength={32} autoComplete="off" onChange={(e) => edit({ name: e.target.value })} />
      </Field>
      <div className="versionPick">
        <div className="pair">
          <Field label={t("servers.type")}>
            <Select
              value={value.type}
              options={host.types.map((type) => ({ value: type, label: type }))}
              onValueChange={(picked) => {
                const type = picked as ServerType;
                const version = follow(type, host.versions[type]);
                if (version !== undefined) edit({ type, version });
              }}
            />
          </Field>
          <Field label={t("setup.version")}>
            <Select
              value={value.version}
              aria-describedby={noteId}
              options={host.versions[value.type].map((version) => ({ value: version, label: version, hint: isUnsafe(version) ? t("setup.versionUnsafe") : undefined }))}
              onValueChange={(version) => {
                forget();
                edit({ version });
              }}
            />
          </Field>
        </div>
        {/* Always there, so nothing below it moves. */}
        <p id={noteId} role="status" className="beyField__hint">
          {note(t)}
        </p>
      </div>
      <MemoryField host={host} value={value.memory} others={others} onChange={(memory) => edit({ memory })} />
    </>
  );
}
