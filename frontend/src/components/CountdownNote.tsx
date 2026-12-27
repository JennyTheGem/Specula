import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { attempt } from "../actions";
import { api, type Server } from "../api";
import { clockText, type Countdown } from "../countdown";
import { useCan } from "../store";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { stopwatch } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";

/** "Restart in 4:05", counting down. */
export function CountdownText({ countdown: { action, until } }: { countdown: Countdown }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const time = clockText(Math.max(0, Math.ceil((until - now) / 1000)));
  return <span role="timer">{t(`countdown.left.${action}`, { time })}</span>;
}

/** The running countdown. Everyone sees it, admins can cancel it. */
export default function CountdownNote({ server: { id }, countdown }: { server: Server; countdown: Countdown }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const manage = useCan(id)("manage");

  // It leaves on its own too: focus on Cancel goes to the server's name.
  useLayoutEffect(() => {
    const node = root.current;
    const title = node?.closest(".pane")?.querySelector<HTMLElement>("h1");
    return () => {
      if (node?.contains(document.activeElement)) requestAnimationFrame(() => title?.focus());
    };
  }, []);

  const cancel = async () => {
    if (busy) return;
    setBusy(true);
    await attempt(() => api.cancelPlan(id), { done: t("countdown.cancelled"), failed: t("countdown.cancelFailed") });
    setBusy(false);
  };

  return (
    <div ref={root} className="countdown">
      <DrawnIcon icon={stopwatch} play="off" />
      <div>
        <p className="countdown__left">
          <CountdownText countdown={countdown} />
        </p>
        {countdown.message && <p className="meta selectable">{countdown.message}</p>}
      </div>
      {manage && (
        <Button size="sm" tone="secondary" keepLabel status={busy ? "loading" : "idle"} aria-label={t("countdown.cancel")} onClick={() => void cancel()}>
          {t("power.cancel")}
        </Button>
      )}
    </div>
  );
}
