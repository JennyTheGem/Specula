import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { attempt } from "../actions";
import { api, type SetupInfo } from "../api";
import { firstValues } from "../newServer";
import { useStore } from "../store";
import Button from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import ServerFields from "./ServerFields";

type FormProps = { host: SetupInfo; busy: boolean; onBusy: (busy: boolean) => void; onClose: () => void };

function Form({ host, busy, onBusy, onClose }: FormProps) {
  const { t } = useTranslation();
  const servers = useStore((s) => s.servers);
  const [values, setValues] = useState(() => firstValues(host));
  const [error, setError] = useState("");

  const add = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy) return;
    const wanted = values.name.trim();
    if (!wanted) return setError(t("setup.serverNameError"));
    if (servers.some((s) => s.name.toLowerCase() === wanted.toLowerCase())) return setError(t("servers.nameTaken"));
    onBusy(true);
    const added = await attempt(() => api.addServer({ ...values, name: wanted }), { done: t("servers.added", { name: wanted }), failed: t("servers.addFailed") });
    onBusy(false);
    if (added) onClose();
  };

  return (
    <form className="stack" onSubmit={add} noValidate>
      <ServerFields
        host={host}
        value={values}
        nameError={error || undefined}
        others={servers.reduce((sum, s) => sum + s.memory.limit, 0)}
        onChange={(next) => {
          setValues(next);
          setError("");
        }}
      />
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
