import { useTranslation } from "react-i18next";

import { Switch } from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import NumberInput from "../beyond/primitives/numberInput";

type Props<Value> = { label: string; hint?: string; value: Value; disabled?: boolean; onChange: (value: Value) => void };

export function SwitchField({ label, hint, value, disabled, onChange }: Props<boolean>) {
  return (
    <Field label={label} hint={hint} layout="inline">
      <Switch checked={value} disabled={disabled} onCheckedChange={onChange} />
    </Field>
  );
}

/** A number past its limits stays as typed, so the error can say what is wrong. An emptied field gets its value back. */
export function NumberField({ label, hint, value, limits, error, onChange }: Props<number> & { limits: { min: number; max: number }; error?: string }) {
  const { t, i18n } = useTranslation();
  return (
    <Field label={label} hint={hint} error={error} layout="inline">
      <NumberInput
        {...limits}
        value={value}
        clampOnCommit={false}
        locale={i18n.resolvedLanguage}
        decrementLabel={t("game.less", { label })}
        incrementLabel={t("game.more", { label })}
        onValueChange={(next) => next !== null && onChange(next)}
      />
    </Field>
  );
}
