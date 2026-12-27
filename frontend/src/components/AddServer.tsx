import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { attempt } from "../actions";
import { api, type ServerType, type SetupInfo } from "../api";
import { useStore } from "../store";
import Alert from "./beyond/primitives/alert";
import Button from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import Select from "./beyond/primitives/select";
import Slider from "./beyond/primitives/slider";

type FormProps = { host: SetupInfo; busy: boolean; onBusy: (busy: boolean) => void; onClose: () => void };

function Form({ host, busy, onBusy, onClose }: FormProps) {
  const { t } = useTranslation();
  const servers = useStore((s) => s.servers);
  const [name, setName] = useState("");
  const [type, setType] = useState<ServerType>(host.types[0]);
  const [version, setVersion] = useState(host.versions[0]);
  const [memory, setMemory] = useState(Math.min(4, host.hostMemory));
  const [error, setError] = useState("");
  const planned = memory + servers.reduce((sum, s) => sum + s.memory.limit, 0);

  const add = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy) return;
    const wanted = name.trim();
    if (!wanted) return setError(t("setup.serverNameError"));
    if (servers.some((s) => s.name.toLowerCase() === wanted.toLowerCase())) return setError(t("servers.nameTaken"));
    onBusy(true);
    const added = await attempt(() => api.addServer({ name: wanted, type, version, memory }), { done: t("servers.added", { name: wanted }), failed: t("servers.addFailed") });
    onBusy(false);
    if (added) onClose();
  };

  return (
    <form className="stack" onSubmit={add} noValidate>
      <Field label={t("setup.serverName")} error={error || undefined}>
        <Input
          value={name}
          maxLength={32}
          autoComplete="off"
          onChange={(e) => {
            setName(e.target.value);
            setError("");
          }}
        />
      </Field>
      <div className="pair">
        <Field label={t("servers.type")}>
          <Select value={type} options={host.types.map((value) => ({ value, label: value }))} onValueChange={(value) => setType(value as ServerType)} />
        </Field>
        <Field label={t("setup.version")}>
          <Select value={version} options={host.versions.map((value) => ({ value, label: value }))} onValueChange={setVersion} />
        </Field>
      </div>
      <Field label={t("setup.memory")} hint={t("setup.total", { used: planned, total: host.hostMemory })}>
        <Slider value={memory} min={1} max={host.hostMemory} step={1} variant="classic" tone="accent" format={(value) => t("setup.gb", { value })} onValueChange={setMemory} />
      </Field>
      <Alert tone="warning" open={planned > host.hostMemory}>
        {t("setup.tooMuch")}
      </Alert>
      <Dialog.Actions>
        <Button tone="secondary" disabled={busy} onClick={onClose}>
          {t("power.cancel")}
        </Button>
        <Button type="submit" tone="primary" status={busy ? "loading" : "idle"}>
          {t("servers.add")}
        </Button>
      </Dialog.Actions>
    </form>
  );
}

/** The button and its form. */
export default function AddServer() {
  const { t } = useTranslation();
  const [host, setHost] = useState<SetupInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = () => setOpen(false);

  const show = async () => {
    if (busy) return;
    setBusy(true);
    await attempt(async () => {
      setHost(await api.setupInfo());
      setOpen(true);
    });
    setBusy(false);
  };

  return (
    <>
      <Button tone="secondary" status={busy && !open ? "loading" : "idle"} onClick={() => void show()}>
        {t("servers.add")}
      </Button>
      <Dialog open={open} onClose={close} dismissible={!busy} title={t("servers.addTitle")}>
        {host && <Form host={host} busy={busy} onBusy={setBusy} onClose={close} />}
      </Dialog>
    </>
  );
}
