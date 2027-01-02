import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { instant, powerKey, restart, stop } from "../actions";
import { api, type Server } from "../api";
import { isHopeless, serverProblem } from "../problem";
import { momentText } from "../schedule";
import { useCan, useRunning } from "../store";
import { useStop } from "../useStop";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { restart as restartIcon, stop as stopIcon } from "./beyond/icons/plain";
import Alert from "./beyond/primitives/alert";
import Button, { Switch } from "./beyond/primitives/button";
import Field from "./beyond/primitives/field";
import Meter from "./beyond/primitives/meter";
import Skeleton from "./beyond/primitives/skeleton";
import CopyText from "./beyond/text/copyText";
import CountdownNote from "./CountdownNote";
import CrashNote from "./CrashNote";
import MaintenanceNote from "./MaintenanceNote";
import MaintenanceSwitch from "./MaintenanceSwitch";
import PowerSwitch from "./PowerSwitch";
import RestartNotice from "./RestartNotice";
import StateText from "./StateText";

/** The same parts as below, as far as it is known who will read them. */
export function LoadingControls({ manage }: { manage: boolean }) {
  return (
    <section className="pane controls">
      <div className="controls__power">
        {manage && <Skeleton className="loadingPower" />}
        <div>
          <h1>
            <Skeleton shape="text" className="loadingName" />
          </h1>
          <p className="meta">
            <Skeleton shape="text" className="loadingNote" />
          </p>
        </div>
      </div>
      {/* Memory, CPU, the address and its neighbours, the switches. */}
      {(manage ? [1, 1, 3, 1, 1] : [1, 1, 2]).map((lines, i) => (
        <div key={i}>
          {Array.from({ length: lines }, (_, line) => (
            <div key={line} className="loadingLine">
              <Skeleton shape="text" />
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

export default function ControlsPane({ server }: { server: Server }) {
  const { t, i18n } = useTranslation();
  const { id, name, state, trouble, memory, cpu, nextJob } = server;
  const running = state === "online";
  // Nothing uses 0 GB while it runs.
  const measured = memory.used > 0;
  // About how it ended, not why it is off: everyone reads it, and it can run again.
  const ended = trouble === "unclean" || trouble === "outOfMemory";
  const manage = useCan(id)("manage");
  const power = useRunning()(powerKey(server));
  const restarting = power?.act === "restart";
  const noRestart = !restarting && (!running || power?.late);
  const starting = state === "starting";
  const { stopping } = useStop(server);

  const setAutoRestart = (on: boolean) =>
    void instant(id, {
      key: "restartAfterCrash",
      apply: ({ restartAfterCrash }) => (restartAfterCrash === on ? null : { restartAfterCrash: on }),
      send: () => api.setRestartAfterCrash(id, on),
      failed: (error) => serverProblem(error, name, t("overview.autoRestartFailed")),
      hopeless: isHopeless,
    });

  const gb = (value: number) => value.toLocaleString(i18n.resolvedLanguage, { maximumFractionDigits: 1 });
  const zones = { highLabel: t("overview.high"), criticalLabel: t("overview.critical"), lowLabel: t("overview.low"), low: 0, optimum: 0, marks: false, showValue: true };

  return (
    <section className="pane controls" aria-label={t("overview.controls")}>
      <div className="controls__power">
        {manage && <PowerSwitch server={server} className="power--big" />}
        <div>
          <h1 tabIndex={-1}>{name}</h1>
          <p className="meta">
            <StateText server={server} />
          </p>
        </div>
        {/* One button for both, so the focus stays. */}
        {manage && (
          <Button
            shape="square"
            tone="ghost"
            icon={starting ? <DrawnIcon icon={stopIcon} /> : <DrawnIcon icon={restartIcon} dashed={noRestart} />}
            label={t(starting ? "power.stop" : "power.restart")}
            status={(starting ? stopping : restarting) ? "loading" : "idle"}
            disabled={!starting && noRestart}
            focusableWhenDisabled
            onClick={() => (starting ? stop(server) : restart(server))}
          />
        )}
      </div>
      <span role="status" className="sr-only">
        {server.countdown ? t(`countdown.running.${server.countdown.action}`, { name }) : t(state === "crashed" && server.restartAfterCrash && server.nextTryAt !== null ? "overview.comesBack" : `overview.${state}`, { name })}
        {server.maintenance && `. ${t("maintenance.isOn", { name })}`}
      </span>

      {server.countdown && <CountdownNote key={server.countdown.until} server={server} countdown={server.countdown} />}

      {server.maintenance && <MaintenanceNote {...server.maintenance} />}

      {trouble && <Alert tone={ended ? "warning" : "danger"}>{t(manage || ended ? `overview.trouble.${trouble}` : trouble === "notStopped" ? "power.stopFailed" : "power.startFailed", { name })}</Alert>}

      {state === "crashed" && <CrashNote server={server} />}

      {manage && <RestartNotice server={server} />}

      {running && (
        <>
          <Meter {...zones} label={t("overview.memory")} value={memory.used} max={memory.limit} high={memory.limit * 0.85} valueText={measured ? t("overview.memoryValue", { used: gb(memory.used), limit: gb(memory.limit) }) : t("overview.notMeasured")} />
          <Meter {...zones} label={t("overview.cpu")} value={cpu} max={100} high={80} valueText={measured ? (cpu / 100).toLocaleString(i18n.resolvedLanguage, { style: "percent" }) : t("overview.notMeasured")} />
        </>
      )}

      <dl>
        <dt>{t("overview.address")}</dt>
        <dd>
          <CopyText value={server.address} mono={false} copyLabel={t("overview.copyAddress")} successLabel={t("overview.copied")} errorLabel={t("overview.copyFailed")} />
        </dd>
        <dt>{t("overview.version")}</dt>
        <dd className="selectable">{`${server.type} ${server.version}`}</dd>
        {manage && nextJob && (
          <>
            <dt>{t(`overview.next.${nextJob.action}`)}</dt>
            <dd>
              <Button asChild tone="link" className="roomyLink">
                <Link to={`/servers/${id}/settings/schedule`}>
                  {momentText(nextJob.at, nextJob.timeZone, i18n.resolvedLanguage)}
                  {nextJob.timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone && ` (${nextJob.timeZone})`}
                </Link>
              </Button>
            </dd>
          </>
        )}
      </dl>

      {manage && (
        <>
          <Field label={t("overview.autoRestart")} hint={t("overview.autoRestartHint")} layout="inline">
            <Switch checked={server.restartAfterCrash} onCheckedChange={setAutoRestart} />
          </Field>
          <MaintenanceSwitch server={server} />
        </>
      )}
    </section>
  );
}
