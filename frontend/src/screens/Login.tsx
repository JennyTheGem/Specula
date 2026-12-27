import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api";
import Alert from "../components/beyond/primitives/alert";
import Button from "../components/beyond/primitives/button";
import Field from "../components/beyond/primitives/field";
import Input from "../components/beyond/primitives/input";
import PasswordInput from "../components/beyond/primitives/passwordInput";
import CopyText from "../components/beyond/text/copyText";
import Gate from "../components/Gate";
import { setSession } from "../store";
import { useTitle } from "../useTitle";

export default function Login() {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<"wrong" | "failed" | null>(null);
  useTitle(t("login.title"));

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTried(true);
    setProblem(null);
    if (busy) return;
    if (!name.trim() || !password) {
      const field = event.currentTarget.elements.namedItem(name.trim() ? "password" : "username");
      if (field instanceof HTMLElement) field.focus();
      return;
    }
    setBusy(true);
    try {
      const account = await api.signIn(name.trim(), password);
      if (account) return setSession({ status: "signedIn", account });
      setProblem("wrong");
      setPassword("");
      setTried(false);
    } catch {
      setProblem("failed");
    }
    setBusy(false);
  };

  return (
    <Gate>
      <h1>{t("login.title")}</h1>
      <form className="stack" onSubmit={submit} noValidate>
        {problem && <Alert tone="danger">{t(`login.${problem}`)}</Alert>}
        <Field label={t("login.name")} error={tried && !name.trim() ? t("login.nameMissing") : undefined}>
          <Input name="username" autoFocus value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" autoCapitalize="off" spellCheck={false} />
        </Field>
        <Field label={t("login.password")} error={tried && !password ? t("login.passwordMissing") : undefined}>
          <PasswordInput name="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" showLabel={t("login.show")} capsLockLabel={t("login.caps")} />
        </Field>
        <Button type="submit" tone="solid" size="lg" fullWidth status={busy ? "loading" : "idle"}>
          {t("login.submit")}
        </Button>
      </form>
      <p className="meta">
        {t("login.forgot")} <CopyText value={`docker compose exec backend npm run reset-password ${name.trim() || "<name>"}`} copyLabel={t("overview.copyAddress")} successLabel={t("login.copied")} errorLabel={t("players.failed")} />
      </p>
    </Gate>
  );
}
