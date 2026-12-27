import { useTranslation } from "react-i18next";

import type { Language } from "../../api/pageTexts";
import Button from "../beyond/primitives/button";
import { SWITCHER_LOOK } from "../beyond/primitives/button/groupContext";
import Field from "../beyond/primitives/field";
import Input from "../beyond/primitives/input";
import Textarea from "../beyond/primitives/textarea";
import "./publicPages.css";

const LANGUAGES: { value: Language; name: string }[] = [
  { value: "en", name: "English" },
  { value: "de", name: "Deutsch" },
];

type HeadProps = { language: Language; onLanguage: (language: Language) => void; hint: string };

/** Above the texts of a public page: which language the fields below show. */
export function OwnTextsHead({ language, onLanguage, hint }: HeadProps) {
  const { t } = useTranslation();
  return (
    <div className="ownTexts">
      <h3>{t("joinPage.texts")}</h3>
      <Button.Group type="switcher" label={t("joinPage.language")} value={language} onValueChange={(next) => onLanguage(next as Language)} {...SWITCHER_LOOK}>
        {LANGUAGES.map(({ value: code, name }) => (
          <Button key={code} value={code} lang={code}>
            {name}
          </Button>
        ))}
      </Button.Group>
      <p className="meta">{hint}</p>
    </div>
  );
}

type FieldProps = {
  label: string;
  language: Language;
  value: string;
  /** What the page says without it. */
  placeholder?: string;
  limit: number;
  long?: boolean;
  onChange: (value: string) => void;
};

export function OwnTextField({ label, language, value, placeholder, limit, long, onChange }: FieldProps) {
  const { t } = useTranslation();
  const Control = long ? Textarea : Input;
  return (
    <Field label={label}>
      <Control
        lang={language}
        value={value}
        placeholder={placeholder}
        maxLength={limit}
        remainingLabel={(count: number) => t("join.remaining", { count })}
        {...(long ? { minRows: 2 } : { counter: true })}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}
