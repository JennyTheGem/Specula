import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { attempt } from "../actions";
import { api, type Server } from "../api";
import { toast } from "./beyond/primitives/toast";
import Button, { Switch } from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import MaintenanceForm from "./MaintenanceForm";
import "./maintenance.css";

/** Turning it on asks who can still join. Turning it off is one click with an undo. Admins only. */
export default function MaintenanceSwitch({ server, hint }: { server: Server; hint?: string }) {
  const { t } = useTranslation();
  const { id, name, maintenance } = server;
  const on = maintenance !== null;
  const [asked, setAsked] = useState<{ change: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const changer = useRef<HTMLButtonElement>(null);
  const ask = (change: boolean) => {
    setAsked({ change });
    setOpen(true);
  };

  // Someone else turned it on or off meanwhile. Its own change comes while it is busy.
  const valid = busy || asked?.change === on;
  if (open && !valid) setOpen(false);
  // The button for changes leaves with it, its focus goes to the switch.
  useLayoutEffect(() => {
    const [button, to] = [changer.current, toggle.current];
    return () => {
      if (button && button === document.activeElement) requestAnimationFrame(() => to?.focus());
    };
  }, [on]);

  const end = async () => {
    if (!(await attempt(() => api.endMaintenance(id), { failed: t("maintenance.endFailed") }))) return;
    toast.success(t("maintenance.ended", { name }), { actionLabel: t("players.undo"), action: () => void attempt(() => api.startMaintenance(id, {}, false), { done: t("maintenance.started", { name }) }) });
  };

  return (
    <>
      <Field label={t("maintenance.title")} hint={hint} layout="inline">
        <Switch ref={toggle} checked={on} onCheckedChange={(next) => (next ? ask(false) : end())} />
      </Field>
      {on && (
        <Button ref={changer} className="maintenanceChange" size="sm" tone="secondary" onClick={() => ask(true)}>
          {t("maintenance.change")}
        </Button>
      )}
      <Dialog open={open && valid} onClose={() => setOpen(false)} dismissible={!busy} restoreFocus={() => (asked?.change && changer.current) || toggle.current} title={t(asked?.change ? "maintenance.changeTitle" : "maintenance.startTitle", { name })}>
        <MaintenanceForm server={server} change={asked?.change ?? false} onBusy={setBusy} onClose={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
