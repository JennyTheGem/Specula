import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { isRed } from "../accent";
import { useLook } from "../look";
import { UPTIME_DAYS_NARROW, uptimeShare, type UptimeDay } from "../uptime";
import BarChart from "./beyond/primitives/barChart";
import "./uptimeChart.css";

const NARROW = 560;
// A stop of a minute has to be seen too.
const LEAST = 8;

/** The bar of one day from bottom to top: online, maintenance, offline. */
function paint({ on, off, maintenance }: UptimeDay) {
  const total = on + off + maintenance;
  if (!total) return "var(--uptime-unknown)";
  const shares = [on, maintenance, off].map((part) => (part ? Math.max(LEAST, (part / total) * 100) : 0));
  const sum = shares.reduce((a, b) => a + b);
  const [low, high] = [(shares[0] / sum) * 100, ((shares[0] + shares[1]) / sum) * 100];
  // A gap of 2px parts them.
  const solid = `linear-gradient(to top, var(--uptime-on) calc(${low}% - ${low < 100 ? 1 : 0}px), transparent 0 calc(${high}% + ${high > 0 ? 1 : 0}px), var(--uptime-off) 0)`;
  return maintenance ? `${solid}, var(--uptime-maintenance)` : solid;
}

/** How much of the last 90 days the server was online, a bar for each. A phone shows 30 of them. */
export default function UptimeChart({ days: all, accent }: { days: UptimeDay[]; accent: string | null }) {
  const { t, i18n } = useTranslation();
  const own = useRef<HTMLElement>(null);
  // A server without a colour shows in the one of whoever looks at it.
  const mine = useLook((look) => look.accent);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const measure = () => {
      const width = own.current?.offsetWidth;
      if (width) setNarrow(width < NARROW);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(own.current!);
    return () => observer.disconnect();
  }, []);

  const days = narrow ? all.slice(-UPTIME_DAYS_NARROW) : all;
  // A day is only a date, read as UTC it stays the same one everywhere.
  const named = (day: string, format: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(i18n.resolvedLanguage, { ...format, timeZone: "UTC" }).format(new Date(day));
  const percent = (share: number) => new Intl.NumberFormat(i18n.resolvedLanguage, { style: "percent", maximumFractionDigits: 1 }).format(share / 100);
  const online = (share: number) => t("uptime.online", { share: percent(share) });

  const total = uptimeShare(days);
  const first = days.findIndex((day) => day.on + day.off + day.maintenance > 0);
  const words =
    total === null
      ? t("uptime.none")
      : first === 0
        ? t("uptime.all", { share: percent(total), count: days.length })
        : first === days.length - 1
          ? t("uptime.today", { share: percent(total) })
          : t("uptime.since", { share: percent(total), date: named(days[first].day, { day: "numeric", month: "long" }) });
  const texts = days.map((day) => {
    const share = uptimeShare([day]);
    if (share === null) return t(day.maintenance ? "maintenance.title" : "uptime.unknown");
    return day.maintenance ? t("uptime.withMaintenance", { online: online(share) }) : online(share);
  });
  const has = (is: (day: UptimeDay) => boolean) => days.some(is);

  return (
    <section ref={own} className="uptime" data-green={isRed(accent ?? mine) || undefined} aria-labelledby="uptime-words">
      <h2 id="uptime-words">{words}</h2>
      <BarChart
        label={t("uptime.title")}
        // Every bar is as high as the chart, what is over 100 only says which day it is.
        data={days.map((_, i) => 100 + i)}
        min={0}
        max={100}
        formatValue={(value) => texts[value - 100]}
        colors={days.map(paint)}
        labels={days.map(({ day }, i) => {
          const name = named(day, { weekday: "long", day: "numeric", month: "long" });
          return i === days.length - 1 ? t("uptime.soFar", { day: name }) : name;
        })}
        showLabels={false}
        growIn={false}
        animate={false}
        summary={`${words}.`}
        keyHint={t("uptime.keys")}
        nameHeader={t("player.day")}
        valueHeader={t("uptime.title")}
      />
      {/* The chart says all of it in words. */}
      <div className="uptime__foot meta" aria-hidden>
        <span>{named(days[0].day, { day: "numeric", month: "long" })}</span>
        <ul>
          {has((day) => day.on > 0) && (
            <li>
              <i style={{ background: "var(--uptime-on)" }} />
              {t("state.online")}
            </li>
          )}
          {has((day) => day.off > 0) && (
            <li>
              <i style={{ background: "var(--uptime-off)" }} />
              {t("state.offline")}
            </li>
          )}
          {has((day) => day.maintenance > 0) && (
            <li>
              <i style={{ background: "var(--uptime-maintenance)" }} />
              {t("maintenance.title")}
            </li>
          )}
          {has((day) => !(day.on + day.off + day.maintenance)) && (
            <li>
              <i style={{ background: "var(--uptime-unknown)" }} />
              {t("uptime.unknown")}
            </li>
          )}
        </ul>
        <span>{t("uptime.now")}</span>
      </div>
    </section>
  );
}
