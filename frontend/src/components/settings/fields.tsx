import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Switch } from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import { numberFormat, parseNumber } from "../beyond/primitives/input/numbers";
import NumberInput from "../beyond/primitives/numberInput";

type Props<Value> = { label: string; hint?: string; value: Value; disabled?: boolean; onChange: (value: Value) => void };

/** What nobody can change here, in the place of a control. */
export function Fact({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <dl className="settings__row settings__fact">
      <dt>
        {label}
        <p>{hint}</p>
      </dt>
      <dd>{children}</dd>
    </dl>
  );
}

export function SwitchField({ label, hint, value, disabled, onChange }: Props<boolean>) {
  return (
    <Field label={label} hint={hint} layout="inline">
      <Switch checked={value} disabled={disabled} onCheckedChange={onChange} />
    </Field>
  );
}

const isWhole = (text: string) => /^\s*-?\d+\s*$/.test(text);

/** NaN for a fraction, or it is rounded, or read as 15 in the other language. From 1000 the field shows groups itself: 10,00 is what is left of 10,000. */
function readNumber(text: string, value: number, language?: string) {
  const number = parseNumber(text, language);
  const mark = /\d[.,](?!\d{3}(?!\d))\d/.exec(text);
  const isFraction = mark !== null && !numberFormat(language).format(value).startsWith(text.slice(0, mark.index + 2).trim());
  return isFraction || !Number.isInteger(number) ? Number.NaN : number;
}

/** A number past its limits stays as typed, so the error can say what is wrong. An emptied field gets its value back, a `strict` one is NaN once it is left with anything but a whole number. */
export function NumberField({ label, hint, value, limits, error, strict, onChange }: Props<number> & { limits: { min: number; max: number }; error?: string; strict?: boolean }) {
  const { t, i18n } = useTranslation();
  const leave = (text: string) => {
    if (strict && !isWhole(text)) onChange(Number.NaN);
  };
  return (
    <Field label={label} hint={hint} error={error} layout="inline">
      <NumberInput
        {...limits}
        value={Number.isNaN(value) ? null : value}
        // Without groups, so what is shown reads as a whole number again.
        format={strict ? String : undefined}
        // NaN: a step goes on from the last number.
        parse={(text) => (strict ? (isWhole(text) ? Number(text) : Number.NaN) : readNumber(text, value, i18n.resolvedLanguage))}
        clampOnCommit={false}
        locale={i18n.resolvedLanguage}
        decrementLabel={t("game.less", { label })}
        incrementLabel={t("game.more", { label })}
        onValueChange={(next) => next !== null && onChange(next)}
        onKeyDown={(e) => e.key === "Enter" && leave(e.currentTarget.value)}
        onBlur={(e) => leave(e.currentTarget.value)}
      />
    </Field>
  );
}
