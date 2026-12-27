import { useTranslation } from "react-i18next";

import { powerKey, restart } from "../actions";
import type { Server } from "../api";
import { useRunning } from "../store";
import Alert from "./beyond/primitives/alert";
import Button from "./beyond/primitives/button";

/** Says that saved settings wait for a restart. A stopped server takes them when it starts, so then it says nothing. */
export default function RestartNotice({ server }: { server: Server }) {
  const { t } = useTranslation();
  const running = server.state === "online";
  const power = useRunning()(powerKey(server));
  const restarting = power?.act === "restart";
  return (
    <Alert
      open={server.restartNeeded && (running || server.state === "starting")}
      action={
        <Button size="sm" tone="secondary" status={restarting ? "loading" : "idle"} disabled={!restarting && (!running || power?.late)} focusableWhenDisabled onClick={() => restart(server)}>
          {t("power.restart")}
        </Button>
      }
    >
      {t("settings.server.restartNeeded", { name: server.name })}
    </Alert>
  );
}
