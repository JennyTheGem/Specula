import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api";
import Alert from "../components/beyond/primitives/alert";
import Button from "../components/beyond/primitives/button";
import Field from "../components/beyond/primitives/field";
import Input from "../components/beyond/primitives/input";
import PasswordInput from "../components/beyond/primitives/passwordInput";
import { announce } from "../components/beyond/state/announce";
import CopyText from "../components/beyond/text/copyText";
import Gate from "../components/Gate";
import { setSession, useStore } from "../store";
import { useTitle } from "../useTitle";

export default function Login() {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<"wrong" | "failed" | null>(null);
  const ended = useStore((s) => s.ended);
  const first = useRef<HTMLInputElement>(null);
  useTitle(t("login.title"));

  // Focus is in the first field, so nobody would hear the line.
  useEffect(() => {
    if (ended) announce(t("login.ended"));
  }, [ended, t]);

  // A question that was open gives focus back to the page's head as it goes.
  useEffect(() => {
    if (!ended) return;
    const frame = requestAnimationFrame(() => first.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [ended]);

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
      const session = await api.signIn(name.trim(), password);
      if (session) return setSession(session);
      setProblem("wrong");
      useStore.setState({ ended: false });
      setPassword("");
      setTried(false);
    } catch {
      setProblem("failed");
      useStore.setState({ ended: false });
    }
    setBusy(false);
  };

  return (
    <Gate>
      <h1>{t("login.title")}</h1>
      <form className="stack" onSubmit={submit} noValidate>
        {ended && !problem && <p>{t("login.ended")}</p>}
        {problem && <Alert tone="danger">{t(`login.${problem}`)}</Alert>}
        <Field label={t("login.name")} error={tried && !name.trim() ? t("login.nameMissing") : undefined}>
          <Input ref={first} name="username" autoFocus value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" autoCapitalize="off" spellCheck={false} />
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
