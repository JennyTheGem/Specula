import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { SETUP_CODE_LENGTH } from "../../../shared/setupCode.ts";
import { api, sampleSetupCode } from "../api";
import { clockText } from "../countdown";
import { setSession } from "../store";
import Alert from "./beyond/primitives/alert";
import Badge from "./beyond/primitives/badge";
import Button from "./beyond/primitives/button";
import Field from "./beyond/primitives/field";
import OtpInput from "./beyond/primitives/otpInput";
import { announce } from "./beyond/state/announce";
import CopyText from "./beyond/text/copyText";

type Props = {
  /** How long no code counts, in ms. */
  waitFor: number;
  /** Settles once the setup is there. */
  onAccepted: () => Promise<void>;
};

/** Stands before the setup: only who can read the server's log gets past it. */
export default function SetupCode({ waitFor, onAccepted }: Props) {
  const { t } = useTranslation();
  const field = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<"codeShort" | "codeWrong">();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => performance.now());
  const [until, setUntil] = useState(now + waitFor);
  const waiting = until > now;

  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      const at = performance.now();
      setNow(at);
      if (at >= until) announce(t("setup.codeAgain"), "polite", field.current);
    }, 250);
    return () => clearInterval(timer);
  }, [waiting, until, t]);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy || waiting) return;
    setFailed(false);
    setProblem(undefined);
    if (code.length < SETUP_CODE_LENGTH) {
      setProblem("codeShort");
      field.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const { accepted, waitFor: wait } = await api.sendSetupCode(code);
      if (accepted) return await onAccepted();
      const at = performance.now();
      setNow(at);
      setUntil(at + wait);
      field.current?.focus();
      // Someone may have corrected it meanwhile.
      if (field.current?.value !== code) return;
      if (wait === 0) setProblem("codeWrong");
      // After the input has placed its own caret: back to the first cell, so typing it again replaces it.
      queueMicrotask(() => field.current?.setSelectionRange(0, 1));
    } catch {
      // Set up somewhere else meanwhile: nothing is left to ask for.
      const session = await api.session().catch(() => null);
      if (session && session.status !== "setup") setSession(session);
      else setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const error = waiting ? "codeWait" : problem;
  return (
    <>
      <div className="stack">
        <p>{t("setup.codeIntro")}</p>
        <p>
          {t("setup.codeWhere")} <CopyText value="docker compose logs backend" copyLabel={t("overview.copyAddress")} successLabel={t("login.copied")} errorLabel={t("players.failed")} />
        </p>
      </div>
      <form className="stack" onSubmit={submit} noValidate>
        {failed && <Alert tone="danger">{t("login.failed")}</Alert>}
        <Field label={t("setup.code")} hint={error ? undefined : t("setup.codeHint")} error={error && t(`setup.${error}`)}>
          <OtpInput
            className="codeInput"
            ref={field}
            autoFocus
            name="code"
            length={SETUP_CODE_LENGTH}
            group={SETUP_CODE_LENGTH / 2}
            mode="alphanumeric"
            value={code}
            onValueChange={(value) => {
              setCode(value.toUpperCase());
              setProblem(undefined);
            }}
          />
        </Field>
        <Button type="submit" tone="solid" size="lg" fullWidth disabled={waiting} focusableWhenDisabled status={busy ? "loading" : "idle"}>
          {t("setup.next")}
        </Button>
        {waiting && (
          <p className="meta" role="timer">
            {t("setup.codeLeft", { time: clockText(Math.ceil((until - now) / 1000)) })}
          </p>
        )}
      </form>
      {sampleSetupCode && (
        <p className="meta sampleNote">
          <Badge variant="outline">{t("nav.sample")}</Badge> {t("setup.codeSample")} <CopyText value={sampleSetupCode} copyLabel={t("overview.copyAddress")} successLabel={t("setup.copied")} errorLabel={t("players.failed")} />
        </p>
      )}
    </>
  );
}
