import { useEffect, useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";

import { timeText, WAITS } from "../../countdown";
import { quietTime, type Week } from "../../playHours";
import { EVERY_DAY, isTime, JOB_ACTIONS, longDay, shortDay, type Job, type JobAction } from "../../schedule";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { clock } from "../beyond/icons/plain";
import Button from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import Popover from "../beyond/primitives/popover";
import Select from "../beyond/primitives/select";
import TimeInput from "../beyond/primitives/timeInput";
import { JOB_ICONS } from "./jobIcons";

export type JobFields = Pick<Job, "action" | "days" | "time" | "wait">;

type FormProps = {
  start: JobFields;
  timeZone: string;
  /** When people play, once it is known. */
  week?: Week | null;
  submitLabel: string;
  /** Every change that makes a whole job. A half typed one stays here. */
  onChange?: (fields: JobFields) => void;
  onSubmit: (fields: JobFields) => void;
};

function JobForm({ start, timeZone, week, submitLabel, onChange, onSubmit }: FormProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
  const [fields, setFields] = useState(start);
  const form = useRef<HTMLDivElement>(null);
  const { action, days, time, wait } = fields;
  const daysError = days.length ? undefined : t("schedule.daysError");
  const timeError = isTime(time) ? undefined : t("schedule.timeError");

  const quiet = week ? quietTime(week, days.length ? days : EVERY_DAY) : null;

  const change = (patch: Partial<JobFields>) => {
    const next = { ...fields, ...patch };
    setFields(next);
    if (next.days.length && isTime(next.time)) onChange?.(next);
  };
  const submit = () => {
    if (!daysError && !timeError) return onSubmit(fields);
    form.current?.querySelector<HTMLElement>("[aria-invalid=true], [data-invalid] button")?.focus();
  };

  return (
    <div ref={form} className="job__fields">
      <Field label={t("schedule.what")}>
        <Button.Group type="switcher" tone="field" value={action} onValueChange={(next) => change({ action: next as JobAction })}>
          {JOB_ACTIONS.map((one) => (
            <Button key={one} value={one} icon={<DrawnIcon icon={JOB_ICONS[one]} />}>
              {t(`schedule.${one}`)}
            </Button>
          ))}
        </Button.Group>
      </Field>
      <Field label={t("schedule.days")} error={daysError}>
        <Button.Group type="multi" indicator="fill" tone="field" className="job__days" value={days.map(String)} onValueChange={(next) => change({ days: next.map(Number).sort((a, b) => a - b) })}>
          {EVERY_DAY.map((day) => (
            <Button key={day} value={String(day)} aria-label={longDay(day, language)}>
              {shortDay(day, language)}
            </Button>
          ))}
        </Button.Group>
      </Field>
      <div className="job__pair">
        <Field label={t("schedule.time")} hint={timeZone} error={timeError}>
          <TimeInput
            value={time}
            hourCycle={24}
            segmentLabels={{ hour: t("schedule.hour"), minute: t("schedule.minute") }}
            emptyLabel={t("schedule.empty")}
            pickerLabel={t("schedule.pick")}
            onValueChange={(next) => change({ time: next })}
          />
        </Field>
        <Field label={t("schedule.notice")}>
          <Select
            value={String(wait)}
            options={[0, ...WAITS].map((seconds) => ({ value: String(seconds), label: seconds ? t("schedule.before", { time: timeText(seconds, language) }) : t("schedule.none") }))}
            onValueChange={(next) => change({ wait: Number(next) })}
          />
        </Field>
      </div>
      {quiet && (
        <div className="job__quiet">
          <Button size="sm" tone="secondary" icon={<DrawnIcon icon={clock} dashed={time === quiet.time} />} disabled={time === quiet.time} focusableWhenDisabled onClick={() => change({ time: quiet.time })}>
            {t("schedule.quietTime", { time: quiet.time })}
          </Button>
          <p className="meta">{quiet.players ? t("schedule.quietSome", { count: quiet.players }) : t("schedule.quietNobody")}</p>
        </div>
      )}
      <Button className="job__submit" onClick={submit}>
        {submitLabel}
      </Button>
    </div>
  );
}

/** The fields of a job, at the button that adds or edits it. */
export default function JobPopover({ title, trigger, ...form }: { title: string; trigger: ReactElement } & FormProps) {
  const [open, setOpen] = useState(false);
  // The settings keep this mounted on their other tabs, the back button leads there.
  const { pathname } = useLocation();
  useEffect(() => () => setOpen(false), [pathname]);
  return (
    <Popover side="inline-end" align="start" open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Content title={title}>
        <JobForm
          {...form}
          onSubmit={(fields) => {
            setOpen(false);
            form.onSubmit(fields);
          }}
        />
      </Popover.Content>
    </Popover>
  );
}
