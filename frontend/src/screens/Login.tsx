import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import Alert from "../components/beyond/primitives/alert";
import Button from "../components/beyond/primitives/button";
import Field from "../components/beyond/primitives/field";
import Input from "../components/beyond/primitives/input";
import PasswordInput from "../components/beyond/primitives/passwordInput";
import { announce } from "../components/beyond/state/announce";
import CopyText from "../components/beyond/text/copyText";
import CodeStep from "../components/CodeStep";
import Gate from "../components/Gate";
import NextTry from "../components/NextTry";
import UnencryptedNote from "../components/UnencryptedNote";
import { problemText, waitOf } from "../problem";
import { signIn, useStore } from "../store";
import { useTitle } from "../useTitle";
import { useWait } from "../useWait";

export default function Login() {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The code did not come in time. */
  const [over, setOver] = useState(false);
  const ended = useStore((s) => s.ended);
  const codeStep = useStore((s) => s.codeStep);
  const first = useRef<HTMLInputElement>(null);
  const { waiting, left, start } = useWait(first);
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

  // A reload or the forward button ends up on the entry of a code step that is gone. The next back would do nothing there.
  useEffect(() => {
    const look = () => {
      if (window.history.state?.codeStep && !useStore.getState().codeStep) window.history.back();
    };
    const timer = setTimeout(look);
    window.addEventListener("popstate", look);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("popstate", look);
    };
  }, []);

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || waiting) return;
    setTried(true);
    setProblem(null);
    setOver(false);
    if (!name.trim() || !password) {
      const field = event.currentTarget.elements.namedItem(name.trim() ? "password" : "username");
      if (field instanceof HTMLElement) field.focus();
      return;
    }
    setBusy(true);
    try {
      if (!(await signIn(name.trim(), password))) {
        setProblem(t("login.wrong"));
        useStore.setState({ ended: false });
      }
      setPassword("");
      setTried(false);
    } catch (error) {
      const wait = waitOf(error);
      if (wait) start(wait);
      else setProblem(problemText(error));
      useStore.setState({ ended: false });
    }
    setBusy(false);
  };

  if (codeStep) {
    const back = (late: boolean) => {
      setName(codeStep.name);
      setOver(late);
      useStore.setState({ codeStep: null });
    };
    return (
      <Gate>
        <CodeStep key={codeStep.until} step={codeStep} onBack={() => back(false)} onOver={() => back(true)} />
      </Gate>
    );
  }
  return (
    <Gate>
      <h1>{t("login.title")}</h1>
      <form className="stack" onSubmit={submit} noValidate>
        <UnencryptedNote />
        {over && !problem && !waiting && <Alert tone="warning">{t("login.codeOver")}</Alert>}
        {ended && !over && !problem && !waiting && <p>{t("login.ended")}</p>}
        {(waiting || problem) && <Alert tone="danger">{waiting ? t("login.wait") : problem}</Alert>}
        <Field label={t("login.name")} error={tried && !name.trim() ? t("login.nameMissing") : undefined}>
          <Input ref={first} name="username" autoFocus={!name} value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" autoCapitalize="off" spellCheck={false} />
        </Field>
        <Field label={t("login.password")} error={tried && !password ? t("login.passwordMissing") : undefined}>
          <PasswordInput name="password" autoFocus={name !== ""} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" showLabel={t("login.show")} capsLockLabel={t("login.caps")} />
        </Field>
        <Button type="submit" tone="solid" size="lg" fullWidth disabled={waiting} focusableWhenDisabled status={busy ? "loading" : "idle"}>
          {t("login.submit")}
        </Button>
        <NextTry left={left} />
      </form>
      <p className="meta">
        {t("login.forgot")} <CopyText value={`docker compose exec backend npm run reset-password ${name.trim() || "<name>"}`} copyLabel={t("overview.copyAddress")} successLabel={t("login.copied")} errorLabel={t("menu.copyFailed")} />
      </p>
    </Gate>
  );
}
