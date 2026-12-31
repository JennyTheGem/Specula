import { useTranslation } from "react-i18next";

import { isHeld, powerKey, start, stop } from "../actions";
import type { Server } from "../api";
import { useRunning } from "../store";
import { Switch } from "./beyond/primitives/button";

/** The server's power. It moves once the server really changed, until then it spins. So it does during a backup or restore, which holds a start back. */
export default function PowerSwitch({ server, className }: { server: Server; className?: string }) {
  const { t } = useTranslation();
  const { state } = server;
  const running = useRunning()(powerKey(server));
  // A restart has a button of its own.
  const pressed = running && (running.act !== "restart" || running.late);
  return (
    <Switch
      className={className}
      label={t("power.label", { name: server.name })}
      checked={state === "online" || state === "stopping"}
      status={pressed || isHeld(server) || state === "starting" || state === "stopping" ? "loading" : "idle"}
      onCheckedChange={(on) => void (on ? start(server) : stop(server))}
    />
  );
}
