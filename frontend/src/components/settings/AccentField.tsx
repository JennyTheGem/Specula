import { useTranslation } from "react-i18next";

import { GREEN } from "../../accent";
import { useLook } from "../../look";
import Button from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import AccentPicker from "./AccentPicker";

// The picker reports only a change, so what it shows while nothing is picked is one step off, or that very colour could not be picked.
const beside = (hex: string) => `#${(parseInt(hex.slice(1), 16) ^ 1).toString(16).padStart(6, "0")}`;

/** A server's accent, null for none. */
export default function AccentField({ value, onChange }: { value: string | null; onChange: (accent: string | null) => void }) {
  const { t } = useTranslation();
  const own = useLook((s) => s.accent) ?? GREEN;
  return (
    <Field label={t("settings.accent")} hint={t(value ? "serverAccent.hint" : "serverAccent.noneHint")} layout="inline">
      <div className="accentField">
        <Button tone="secondary" disabled={value === null} focusableWhenDisabled onClick={() => onChange(null)}>
          {t("serverAccent.none")}
        </Button>
        <AccentPicker value={value ?? beside(own)} shown={value ?? own} onChange={onChange} />
      </div>
    </Field>
  );
}
