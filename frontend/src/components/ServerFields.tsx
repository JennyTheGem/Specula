import { useTranslation } from "react-i18next";

import type { NewServer, ServerType, SetupInfo } from "../api";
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

/** What a new server needs, in the setup and in the form that adds one. */
export default function ServerFields({ host, value, onChange, nameError, others = 0 }: Props) {
  const { t } = useTranslation();
  const planned = value.memory + others;
  const edit = (patch: Partial<NewServer>) => onChange({ ...value, ...patch });
  return (
    <>
      <Field label={t("setup.serverName")} error={nameError}>
        <Input value={value.name} maxLength={32} autoComplete="off" onChange={(e) => edit({ name: e.target.value })} />
      </Field>
      <div className="pair">
        <Field label={t("servers.type")}>
          <Select value={value.type} options={host.types.map((type) => ({ value: type, label: type }))} onValueChange={(type) => edit({ type: type as ServerType })} />
        </Field>
        <Field label={t("setup.version")}>
          <Select value={value.version} options={host.versions.map((version) => ({ value: version, label: version }))} onValueChange={(version) => edit({ version })} />
        </Field>
      </div>
      <Field label={t("setup.memory")} hint={t("setup.total", { used: planned, total: host.hostMemory })}>
        <Slider value={value.memory} min={1} max={host.hostMemory} step={1} variant="classic" tone="accent" format={(gb) => t("setup.gb", { value: gb })} onValueChange={(memory) => edit({ memory })} />
      </Field>
      <Alert tone="warning" open={planned > host.hostMemory}>
        {t("setup.tooMuch")}
      </Alert>
    </>
  );
}
