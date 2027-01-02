import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import { busiest, hourText, mostOf, quietest, type Week } from "../playHours";
import { longDay, shortDay } from "../schedule";
import { useMedia } from "./beyond/media/useBreakpoint";
import Heatmap from "./beyond/primitives/heatmap";
import Skeleton from "./beyond/primitives/skeleton";
import Failed from "./Failed";
import Loading from "./Loading";
import Pane from "./Pane";
import "./playHours.css";
import { usePlayWeek } from "./usePlayWeek";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const DAYS = [1, 2, 3, 4, 5, 6, 7];
// The chart shades by the value, so off and nobody are values below one player.
const OFF = 0.5;
const NOBODY = 1.5;

function Chart({ week, most, summary }: { week: Week | null; most: number; summary?: string }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  // A phone has room for 7 columns, not for 24.
  const upright = useMedia("(max-width: 45rem)");
  const valueOf = (day: number, hour: number) => {
    const players = week?.[day - 1][hour];
    return players === undefined ? null : players === null ? OFF : players + NOBODY;
  };
  const days = DAYS.map((day) => shortDay(day, language));
  const unknown = week?.flat().includes(undefined);
  return (
    <div className="playHours" style={{ "--hours-top": most + 1, "--hours-span": Math.max(1, most - 1) } as CSSProperties}>
      <Heatmap
        label={t("playHours.title")}
        loading={!week}
        loadingLabel={t("playHours.loading")}
        loadingCount={upright ? 24 : 7}
        data={week ? (upright ? HOURS.map((hour) => DAYS.map((day) => valueOf(day, hour))) : DAYS.map((day) => HOURS.map((hour) => valueOf(day, hour)))) : []}
        rows={upright ? HOURS.map(hourText) : days}
        columns={upright ? days : HOURS.map((hour) => hourText(hour).slice(0, 2))}
        min={0}
        max={most + 2}
        levels={most + 3}
        legend={false}
        fadeIn={false}
        cellLabel={({ row, column }) => {
          const [day, hour] = upright ? [column + 1, row] : [row + 1, column];
          return `${longDay(day, language)}, ${t("schedule.range", { from: hourText(hour), to: hourText((hour + 1) % 24) })}`;
        }}
        formatValue={(value) => (value === OFF ? t("playHours.off") : value === NOBODY ? t("playHours.nobody") : t("players.count", { count: value - NOBODY }))}
        noValue={t("playHours.unknown")}
        summary={summary}
        keyHint={t("playHours.keys")}
      />
      {/* Each hour says it in words. */}
      <ul className="playHours__legend meta" aria-hidden>
        <li>
          <i data-level={2} style={{ "--bey-heatmap-t": 1 / (most + 1) } as CSSProperties} />
          {t("playHours.nobody")}
        </li>
        {most > 0 && (
          <li>
            {Array.from({ length: Math.min(most, 5) }, (_, i) => (
              <i key={i} data-level={3} style={{ "--bey-heatmap-t": (2 + (most > 1 ? (i / (Math.min(most, 5) - 1)) * (most - 1) : 0)) / (most + 1) } as CSSProperties} />
            ))}
            {most === 1 ? t("players.count", { count: 1 }) : t("schedule.range", { from: 1, to: t("players.count", { count: most }) })}
          </li>
        )}
        <li>
          <i data-level={1} style={{ "--bey-heatmap-t": 0 } as CSSProperties} />
          {t("playHours.off")}
        </li>
        {unknown && (
          <li>
            <i data-level={0} />
            {t("playHours.unknown")}
          </li>
        )}
      </ul>
    </div>
  );
}

function LoadingHours() {
  const { t } = useTranslation();
  // As many lines as the sentence takes there.
  const narrow = useMedia("(max-width: 45rem)");
  return (
    <Loading label={t("playHours.loading")}>
      <div className="playHoursPane__words">
        <Skeleton shape="text" lines={narrow ? 3 : 1} />
      </div>
      <Chart week={null} most={1} />
    </Loading>
  );
}

/** Before the server has arrived. */
export function LoadingPlayHours() {
  const { t } = useTranslation();
  return (
    <Pane className="playHoursPane" fill={false} title={t("playHours.title")} note={t("playHours.note")}>
      <LoadingHours />
    </Pane>
  );
}

/** The last 7 days by weekday and hour. Says when nobody is there, for a restart or a backup. */
export default function PlayHoursPane({ server }: { server: Server }) {
  const { t, i18n } = useTranslation();
  const { week, timeZone, failed, again, trying } = usePlayWeek(server.id);
  const most = week ? mostOf(week) : 1;

  const words = () => {
    const top = week && busiest(week);
    const quiet = week && quietest(week);
    if (!top) return t("playHours.nobodyAtAll");
    // Else the same hour would be both, as when there is only one.
    const times = quiet && quiet.players < top.players && { from: hourText(quiet.from), to: hourText(quiet.to) };
    return [
      t("playHours.busiest", { day: longDay(top.day, i18n.resolvedLanguage), time: hourText(top.hour), count: top.players }),
      times && (quiet.players ? t("playHours.fewest", { ...times, count: quiet.players }) : t("playHours.nobodyFrom", times)),
    ]
      .filter(Boolean)
      .join(" ");
  };

  const elsewhere = timeZone !== undefined && timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone;
  const summary = words();
  return (
    <Pane className="playHoursPane" fill={false} title={t("playHours.title")} note={elsewhere ? t("playHours.noteZone", { zone: timeZone }) : t("playHours.note")}>
      {!week ? (
        failed ? (
          <div className="pane__empty">
            <Failed again={again} trying={trying}>{t("playHours.failed")}</Failed>
          </div>
        ) : (
          <LoadingHours />
        )
      ) : most >= 0 ? (
        <>
          <p className="playHoursPane__words">{summary}</p>
          <Chart week={week} most={most} summary={summary} />
        </>
      ) : (
        <p className="pane__empty">{t("playHours.none")}</p>
      )}
    </Pane>
  );
}
