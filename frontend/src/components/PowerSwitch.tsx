import { useTranslation } from "react-i18next";

import { start, stop } from "../actions";
import type { Server } from "../api";
import { Switch } from "./beyond/primitives/button";

/** The server's power. It moves once the server really changed, until then it spins. So it does during a backup, which holds a start back. */
export default function PowerSwitch({ server, className }: { server: Server; className?: string }) {
  const { t } = useTranslation();
  const { state, backingUp } = server;
  return (
    <Switch
      className={className}
      label={t("power.label", { name: server.name })}
      checked={state === "online" || state === "stopping"}
      status={backingUp || state === "starting" || state === "stopping" ? "loading" : "idle"}
      onCheckedChange={(on) => void (on ? start(server) : stop(server))}
    />
  );
}
