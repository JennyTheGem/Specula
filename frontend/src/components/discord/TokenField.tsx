import type { Ref } from "react";
import { useTranslation } from "react-i18next";

import { isBotToken } from "../../api/discord";
import Field from "../beyond/primitives/field";
import PasswordInput from "../beyond/primitives/passwordInput";

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Shows what is wrong. */
  checked: boolean;
  /** What to do about an empty one. */
  missing: string;
  hint?: string;
  autoFocus?: boolean;
  ref?: Ref<HTMLInputElement>;
};

export default function TokenField({ value, onChange, checked, missing, hint, autoFocus, ref }: Props) {
  const { t } = useTranslation();
  const token = value.trim();
  const error = !checked || isBotToken(token) ? undefined : token ? t("setup.tokenError") : missing;
  return (
    <Field label={t("setup.token")} hint={error ? undefined : hint} error={error}>
      <PasswordInput ref={ref} autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" spellCheck={false} showLabel={t("setup.tokenShow")} capsLockLabel="" />
    </Field>
  );
}
