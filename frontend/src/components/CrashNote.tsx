import { useTranslation } from "react-i18next";

import { powerKey, stop } from "../actions";
import type { Server } from "../api";
import { clockText } from "../countdown";
import { useCan, useRunning } from "../store";
import { useSecondsLeft } from "../useSecondsLeft";
import Alert from "./beyond/primitives/alert";
import Button from "./beyond/primitives/button";
import { TimerNote } from "./CountdownNote";

function TryText({ at }: { at: number }) {
  const { t } = useTranslation();
  const left = useSecondsLeft(at);
  return <span role="timer">{left > 0 ? t("overview.comesBackIn", { time: clockText(left) }) : t("overview.comesBackSoon")}</span>;
}

/** Whether a crashed server starts again by itself. Everyone sees it, admins can end the wait. */
export default function CrashNote({ server }: { server: Server }) {
  const { t } = useTranslation();
  const { id, name, restartAfterCrash, nextTryAt } = server;
  const manage = useCan(id)("manage");
  const ending = useRunning()(powerKey(server))?.act === "stop";

  // The switch can be off already while the backend still has to tell that nothing is waited for.
  if (restartAfterCrash && nextTryAt !== null)
    return (
      <TimerNote
        left={<TryText at={nextTryAt} />}
        action={
          manage && (
            <Button size="sm" tone="secondary" keepLabel status={ending ? "loading" : "idle"} onClick={() => void stop(server)}>
              {t("overview.keepOff")}
            </Button>
          )
        }
      />
    );
  return <Alert tone="danger">{t(`overview.${restartAfterCrash ? "staysOff" : "staysDown"}${manage ? "" : "Wait"}`, { name })}</Alert>;
}
