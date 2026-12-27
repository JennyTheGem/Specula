import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { timeText } from "../../countdown";
import type { Week } from "../../playHours";
import { DAILY_BACKUP, dayRanges, EVERY_DAY, MAX_JOBS, momentText, shortDay, type Job, type Skipped } from "../../schedule";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { clock, edit, plus, trash, warning } from "../beyond/icons/plain";
import Button, { Switch } from "../beyond/primitives/button";
import EmptyState from "../beyond/primitives/emptyState";
import type { SectionProps } from "../GeneralSettings";
import { usePlayWeek } from "../usePlayWeek";
import { JOB_ICONS } from "./jobIcons";
import JobPopover, { type JobFields } from "./JobPopover";

type RowProps = {
  job: Job;
  timeZone: string;
  week: Week | null;
  skipped?: Skipped;
  onChange: (patch: Partial<Job>) => void;
  onRemove: () => void;
};

/** A sentence, what it is made of opens at its edit button. */
function JobRow({ job, timeZone, week, skipped, onChange, onRemove }: RowProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const { action, days, time, on, wait } = job;
  const title = `job-${job.id}`;

  const short = dayRanges(days).map(([from, to]) => (from === to ? shortDay(from, language) : t("schedule.range", { from: shortDay(from, language), to: shortDay(to, language) })));
  const when = days.length === EVERY_DAY.length ? t("schedule.everyDay") : short.join(", ");

  return (
    <li className={on ? "job" : "job job--off"}>
      <div className="job__row">
        <DrawnIcon icon={JOB_ICONS[action]} dashed={!on} play="off" />
        <div className="job__text">
          <h3 id={title}>{[t(`schedule.${action}`), when, time].join(", ")}</h3>
          <p>{wait ? t("schedule.told", { time: timeText(wait, language) }) : t("schedule.untold")}</p>
          {skipped && (
            <p className="job__note">
              <DrawnIcon icon={warning} play="off" /> {t(`schedule.skipped.${skipped.why}`, { when: momentText(skipped.at, timeZone, language) })}
            </p>
          )}
        </div>
        <div className="job__actions">
          <Switch checked={on} aria-labelledby={title} onCheckedChange={(next) => onChange({ on: next })} />
          <JobPopover
            title={t("schedule.editTitle")}
            trigger={<Button shape="square" tone="ghost" icon={<DrawnIcon icon={edit} />} label={t("schedule.edit")} aria-describedby={title} />}
            start={{ action, days, time, wait }}
            timeZone={timeZone}
            week={week}
            submitLabel={t("schedule.done")}
            onChange={onChange}
            onSubmit={() => {}}
          />
          <Button shape="square" tone="ghost" icon={<DrawnIcon icon={trash} />} label={t("schedule.remove")} aria-describedby={title} onClick={onRemove} />
        </div>
      </div>
    </li>
  );
}

/** Backups and restarts that happen on their own. */
export default function ScheduleSection({ server, host: { timeZone }, saved, values, onChange }: SectionProps<"schedule">) {
  const { t } = useTranslation();
  const { jobs } = values;
  const { week } = usePlayWeek(server.id);
  const section = useRef<HTMLElement>(null);
  const focusNext = useRef<string | null>(null);
  const full = jobs.length >= MAX_JOBS;

  useLayoutEffect(() => {
    if (!focusNext.current) return;
    section.current?.querySelector<HTMLElement>(focusNext.current)?.focus();
    focusNext.current = null;
  });

  const change = (next: Job[]) => onChange({ jobs: next });
  // The first one is the backup everyone needs.
  const first = !jobs.some((job) => job.action === "backup");
  const addButton = (
    <JobPopover
      title={t("schedule.add")}
      trigger={
        <Button className="jobs__add" size="sm" tone="secondary" icon={<DrawnIcon icon={plus} dashed={full} />} disabled={full} focusableWhenDisabled>
          {t("schedule.add")}
        </Button>
      }
      start={{ ...DAILY_BACKUP, ...(!first && { action: "restart", time: "06:00" }) }}
      timeZone={timeZone}
      week={week}
      submitLabel={t("schedule.addThis")}
      onSubmit={(fields: JobFields) => {
        focusNext.current = ".jobs__add";
        change([...jobs, { ...DAILY_BACKUP, ...fields, id: Date.now().toString(36) }]);
      }}
    />
  );

  return (
    <section ref={section} className="settings" aria-labelledby="settings-schedule">
      <h2 id="settings-schedule">{t("schedule.title")}</h2>
      {jobs.length === 0 ? (
        <EmptyState icon={<DrawnIcon icon={clock} play="off" />} title={t("schedule.emptyTitle")} description={t("schedule.emptyHint")} action={addButton} />
      ) : (
        <>
          <p className="settings__note">{t("schedule.hint", { zone: timeZone })}</p>
          <ul className="jobs">
            {jobs.map((job) => (
              <JobRow
                key={job.id}
                job={job}
                timeZone={timeZone}
                week={week}
                skipped={saved.skipped.find((one) => one.job === job.id)}
                onChange={(patch) => change(jobs.map((one) => (one.id === job.id ? { ...one, ...patch } : one)))}
                onRemove={() => {
                  focusNext.current = ".jobs__add";
                  change(jobs.filter((one) => one.id !== job.id));
                }}
              />
            ))}
          </ul>
          <div className="jobs__foot">
            {addButton}
            {full && <p>{t("schedule.full", { max: MAX_JOBS })}</p>}
          </div>
        </>
      )}
    </section>
  );
}
