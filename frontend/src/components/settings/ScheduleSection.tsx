import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { timeText, WAITS } from "../../countdown";
import { areJobs, DAILY_BACKUP, dayRanges, EVERY_DAY, isTime, JOB_ACTIONS, longDay, MAX_JOBS, momentText, shortDay, type Job, type JobAction, type Skipped } from "../../schedule";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { archive, clock, edit, plus, restart, trash, warning } from "../beyond/icons/plain";
import Button, { Switch } from "../beyond/primitives/button";
import EmptyState from "../beyond/primitives/emptyState";
import Field from "../beyond/primitives/field";
import Select from "../beyond/primitives/select";
import TimeInput from "../beyond/primitives/timeInput";
import type { SectionProps } from "../GeneralSettings";

const ICONS = { backup: archive, restart };

type RowProps = {
  job: Job;
  timeZone: string;
  skipped?: Skipped;
  open: boolean;
  /** Its mistakes have to be fixed first. */
  held: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<Job>) => void;
  onRemove: () => void;
};

/** A sentence, and the fields it is made of. */
function JobRow({ job, timeZone, skipped, open, held, onToggle, onChange, onRemove }: RowProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const { action, days, time, on, wait } = job;
  const title = `job-${job.id}`;
  const before = (seconds: number) => t("schedule.before", { time: timeText(seconds, language) });

  const short = dayRanges(days).map(([from, to]) => (from === to ? shortDay(from, language) : t("schedule.range", { from: shortDay(from, language), to: shortDay(to, language) })));
  const when = days.length === EVERY_DAY.length ? t("schedule.everyDay") : short.join(", ");
  const daysError = days.length ? undefined : t("schedule.daysError");
  const timeError = isTime(time) ? undefined : t("schedule.timeError");

  return (
    <li className={on ? "job" : "job job--off"}>
      <div className="job__row">
        <DrawnIcon icon={ICONS[action]} dashed={!on} play="off" />
        <div className="job__text">
          <h3 id={title}>{[t(`schedule.${action}`), when, time].filter(Boolean).join(", ")}</h3>
          <p>{wait ? t("schedule.told", { time: timeText(wait, language) }) : t("schedule.untold")}</p>
          {!open && (daysError || timeError) && (
            <p className="job__note">
              <DrawnIcon icon={warning} play="off" /> {daysError ?? timeError}
            </p>
          )}
          {skipped && (
            <p className="job__note">
              <DrawnIcon icon={warning} play="off" /> {t(`schedule.skipped.${skipped.why}`, { when: momentText(skipped.at, timeZone, language) })}
            </p>
          )}
        </div>
        <div className="job__actions">
          <Switch checked={on} aria-labelledby={title} onCheckedChange={(next) => onChange({ on: next })} />
          <Button shape="square" tone="ghost" icon={<DrawnIcon icon={edit} dashed={held} />} label={t("schedule.edit")} aria-describedby={title} aria-expanded={open} className={open ? "beyBtn--active" : undefined} disabled={held} focusableWhenDisabled onClick={onToggle} />
          <Button shape="square" tone="ghost" icon={<DrawnIcon icon={trash} />} label={t("schedule.remove")} aria-describedby={title} onClick={onRemove} />
        </div>
      </div>
      {open && (
        <div className="job__fields" role="group" aria-labelledby={title}>
          <Field label={t("schedule.what")}>
            <Button.Group type="switcher" tone="field" value={action} onValueChange={(next) => onChange({ action: next as JobAction })}>
              {JOB_ACTIONS.map((one) => (
                <Button key={one} value={one} icon={<DrawnIcon icon={ICONS[one]} />}>
                  {t(`schedule.${one}`)}
                </Button>
              ))}
            </Button.Group>
          </Field>
          <Field label={t("schedule.days")} error={daysError}>
            <Button.Group type="multi" indicator="fill" tone="field" className="job__days" value={days.map(String)} onValueChange={(next) => onChange({ days: next.map(Number).sort((a, b) => a - b) })}>
              {EVERY_DAY.map((day) => (
                <Button key={day} value={String(day)} aria-label={longDay(day, language)}>
                  {shortDay(day, language)}
                </Button>
              ))}
            </Button.Group>
          </Field>
          <div className="pair">
            <Field label={t("schedule.time")} hint={timeZone} error={timeError}>
              <TimeInput
                value={time}
                hourCycle={24}
                segmentLabels={{ hour: t("schedule.hour"), minute: t("schedule.minute") }}
                emptyLabel={t("schedule.empty")}
                pickerLabel={t("schedule.pick")}
                onValueChange={(next) => onChange({ time: next })}
              />
            </Field>
            <Field label={t("schedule.notice")}>
              <Select value={String(wait)} options={[0, ...WAITS].map((seconds) => ({ value: String(seconds), label: seconds ? before(seconds) : t("schedule.none") }))} onValueChange={(next) => onChange({ wait: Number(next) })} />
            </Field>
          </div>
        </div>
      )}
    </li>
  );
}

/** Backups and restarts that happen on their own. */
export default function ScheduleSection({ host: { timeZone }, saved, values, errors, onChange }: SectionProps<"schedule">) {
  const { t } = useTranslation();
  const { jobs } = values;
  const [opened, setOpened] = useState<readonly string[]>([]);
  const section = useRef<HTMLElement>(null);
  const focusNext = useRef<string | null>(null);
  const full = jobs.length >= MAX_JOBS;

  useLayoutEffect(() => {
    if (!focusNext.current) return;
    section.current?.querySelector<HTMLElement>(focusNext.current)?.focus();
    focusNext.current = null;
  });

  const change = (next: Job[]) => onChange({ jobs: next });
  const add = () => {
    const id = Date.now().toString(36);
    // The first one is the backup everyone needs.
    const isFirst = !jobs.some((job) => job.action === "backup");
    setOpened([...opened, id]);
    focusNext.current = ".job:last-child [aria-checked=true][role=radio]";
    change([...jobs, { id, ...DAILY_BACKUP, ...(!isFirst && { action: "restart", time: "06:00" }) }]);
  };

  const addButton = (
    <Button className="jobs__add" size="sm" tone="secondary" icon={<DrawnIcon icon={plus} dashed={full} />} disabled={full} focusableWhenDisabled onClick={add}>
      {t("schedule.add")}
    </Button>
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
            {jobs.map((job) => {
              const held = Boolean(errors.jobs) && !areJobs([job]);
              return (
                <JobRow
                  key={job.id}
                  job={job}
                  timeZone={timeZone}
                  skipped={saved.skipped.find((one) => one.job === job.id)}
                  open={held || opened.includes(job.id)}
                  held={held}
                  onToggle={() => setOpened(opened.includes(job.id) ? opened.filter((one) => one !== job.id) : [...opened, job.id])}
                  onChange={(patch) => {
                    // Its fields stay once the mistake is gone.
                    if (held && !opened.includes(job.id)) setOpened([...opened, job.id]);
                    change(jobs.map((one) => (one.id === job.id ? { ...one, ...patch } : one)));
                  }}
                  onRemove={() => {
                    focusNext.current = ".jobs__add";
                    change(jobs.filter((one) => one.id !== job.id));
                  }}
                />
              );
            })}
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
