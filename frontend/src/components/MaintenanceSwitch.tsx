import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { run } from "../actions";
import { api, type Server } from "../api";
import { maintenanceProblem } from "../problem";
import { useRunning } from "../store";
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
  const key = `${id}/maintenance`;
  const running = useRunning()(key);
  const busy = running !== undefined;
  const toggle = useRef<HTMLButtonElement>(null);
  const changer = useRef<HTMLButtonElement>(null);
  const ask = (change: boolean) => {
    setAsked({ change });
    setOpen(true);
  };

  // The settings keep this mounted on their other tabs, the back button leads there.
  const { pathname } = useLocation();
  useEffect(() => () => setOpen(false), [pathname]);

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

  const undo = () => run(key, "start", () => api.startMaintenance(id, {}, false), { done: t("maintenance.started", { name }), failed: maintenanceProblem(t("maintenance.startFailed"), name) });
  const end = () => run(key, "end", () => api.endMaintenance(id), { done: t("maintenance.ended", { name }), failed: maintenanceProblem(t("maintenance.endFailed"), name), undo });

  return (
    <>
      <Field label={t("maintenance.title")} hint={hint} layout="inline">
        <Switch ref={toggle} checked={on} status={busy && running.act !== "change" ? "loading" : "idle"} onCheckedChange={(next) => void (next ? ask(false) : end())} />
      </Field>
      {on && (
        <Button ref={changer} className="maintenanceChange" size="sm" tone="secondary" disabled={running?.late} focusableWhenDisabled onClick={() => ask(true)}>
          {t("maintenance.change")}
        </Button>
      )}
      <Dialog open={open && valid} onClose={() => setOpen(false)} dismissible={!busy} restoreFocus={() => (asked?.change && changer.current) || toggle.current} title={t(asked?.change ? "maintenance.changeTitle" : "maintenance.startTitle", { name })}>
        <MaintenanceForm server={server} change={asked?.change ?? false} busy={busy} onClose={() => setOpen(false)} />
      </Dialog>
    </>
  );
}
