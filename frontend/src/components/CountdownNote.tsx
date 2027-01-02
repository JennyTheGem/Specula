import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { run } from "../actions";
import { api, type Server } from "../api";
import { clockText, type Countdown } from "../countdown";
import { useCan, useRunning } from "../store";
import { useSecondsLeft } from "../useSecondsLeft";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { stopwatch } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";

/** "Restart in 4:05", counting down. */
export function CountdownText({ countdown: { action, until } }: { countdown: Countdown }) {
  const { t } = useTranslation();
  const time = clockText(useSecondsLeft(until));
  return <span role="timer">{t(`countdown.left.${action}`, { time })}</span>;
}

/** The line in the controls pane for what comes by itself. left: the text that counts down. */
export function TimerNote({ left, children, action }: { left: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);

  // It leaves on its own too: focus on its button goes to the server's name.
  useLayoutEffect(() => {
    const node = root.current;
    const title = node?.closest(".pane")?.querySelector<HTMLElement>("h1");
    return () => {
      if (node?.contains(document.activeElement)) requestAnimationFrame(() => title?.focus());
    };
  }, []);

  return (
    <div ref={root} className="countdown">
      <DrawnIcon icon={stopwatch} play="off" />
      <div>
        <p className="countdown__left">{left}</p>
        {children}
      </div>
      {action}
    </div>
  );
}

/** The running countdown. Everyone sees it, admins can cancel it. */
export default function CountdownNote({ server: { id }, countdown }: { server: Server; countdown: Countdown }) {
  const { t } = useTranslation();
  const manage = useCan(id)("manage");
  const key = `${id}/countdown`;
  const cancelling = useRunning()(key)?.act === "cancel";

  const cancel = () => run(key, "cancel", () => api.cancelPlan(id), { done: t("countdown.cancelled"), failed: t("countdown.cancelFailed") });

  return (
    <TimerNote
      left={<CountdownText countdown={countdown} />}
      action={
        manage && (
          <Button size="sm" tone="secondary" keepLabel status={cancelling ? "loading" : "idle"} aria-label={t("countdown.cancel")} onClick={() => void cancel()}>
            {t("power.cancel")}
          </Button>
        )
      }
    >
      {countdown.message && <p className="meta selectable">{countdown.message}</p>}
    </TimerNote>
  );
}
