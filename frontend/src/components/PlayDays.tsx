import { useTranslation } from "react-i18next";

import type { PlayerInfo } from "../api";
import BarChart from "./beyond/primitives/barChart";
import { usePlaytime } from "./usePlaytime";

const HOUR = 60 * 60_000;
// The scale ends at one of these, so its line has a round number.
const TOPS = [0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24].map((hours) => hours * HOUR);

/** How long someone played on each of the last days. */
export default function PlayDays({ days }: { days: NonNullable<PlayerInfo["played"]>["days"] }) {
  const { t, i18n } = useTranslation();
  const time = usePlaytime();
  // A day is only a date, read as UTC it stays the same one everywhere.
  const named = (day: string, format: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(i18n.resolvedLanguage, { ...format, timeZone: "UTC" }).format(new Date(day));
  const longest = Math.max(...days.map((d) => d.playtime));
  const played = days.filter((d) => d.playtime > 0).length;
  if (played === 0) return <p>{t("player.noDays", { count: days.length })}</p>;

  const top = TOPS.find((step) => step >= longest) ?? longest;
  const best = days.find((d) => d.playtime === longest)!;
  const summary = t("player.daysSummary", { count: played, total: days.length, day: named(best.day, { weekday: "long", day: "numeric", month: "long" }), time: time(longest) });
  return (
    <div className="playDays">
      <p className="playDays__top meta" aria-hidden>
        {time(top)}
      </p>
      <BarChart
        label={t("player.days")}
        data={days.map((d) => d.playtime)}
        labels={days.map((d) => named(d.day, { weekday: "short", day: "numeric", month: "short" }))}
        showLabels={false}
        min={0}
        max={top}
        guides={[top / 2, top]}
        growIn={false}
        formatValue={(value) => (value ? time(value) : t("player.notPlayed"))}
        summary={`${summary.replace(/\.$/, "")}.`}
        keyHint={t("player.daysKeys")}
        nameHeader={t("player.day")}
        valueHeader={t("player.time")}
      />
      {/* Our own, for the days without play: they are paler and crossed out. */}
      <ol className="playDays__days meta" aria-hidden>
        {days.map(({ day, playtime }) => (
          <li key={day} data-off={playtime === 0 || undefined}>
            <span className="playDays__short">{named(day, { weekday: "short" })}</span>
            <span className="playDays__letter">{named(day, { weekday: "narrow" })}</span>
            <span>{named(day, { day: "numeric" }).replace(".", "")}</span>
          </li>
        ))}
      </ol>
      <p className="meta">{summary}</p>
    </div>
  );
}
