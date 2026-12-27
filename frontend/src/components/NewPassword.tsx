import { useTranslation } from "react-i18next";

import Field from "./beyond/primitives/field";
import PasswordInput from "./beyond/primitives/passwordInput";

type Props = { value: string; onChange: (value: string) => void; label: string; hint: string; error?: string };

/** A field for a password that is being set, with its strength. */
export default function NewPassword({ value, onChange, label, hint, error }: Props) {
  const { t } = useTranslation();
  return (
    <Field label={label} hint={error ? undefined : hint} error={error}>
      <PasswordInput
        name="new-password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="new-password"
        strength
        strengthName={t("setup.strength")}
        strengthLabels={[t("setup.weak"), t("setup.fair"), t("setup.good"), t("setup.strong")]}
        showLabel={t("login.show")}
        capsLockLabel={t("login.caps")}
      />
    </Field>
  );
}
