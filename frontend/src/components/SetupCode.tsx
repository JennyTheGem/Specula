import { useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { SETUP_CODE_LENGTH } from "../../../shared/setupCode.ts";
import { api, sampleSetupCode } from "../api";
import { problemText } from "../problem";
import { setSession } from "../store";
import { useWait } from "../useWait";
import Alert from "./beyond/primitives/alert";
import Badge from "./beyond/primitives/badge";
import Button from "./beyond/primitives/button";
import Field from "./beyond/primitives/field";
import OtpInput from "./beyond/primitives/otpInput";
import CopyText from "./beyond/text/copyText";
import NextTry from "./NextTry";

type Props = {
  /** How long no code counts, in ms. */
  waitFor: number;
  /** One was right already and does not count any more. */
  over?: boolean;
  /** Settles once the setup is there. */
  onAccepted: () => Promise<void>;
};

/** Stands before the setup: only who can read the server's log gets past it. */
export default function SetupCode({ waitFor, over, onAccepted }: Props) {
  const { t } = useTranslation();
  const field = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<"codeShort" | "codeWrong">();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { waiting, left, start } = useWait(field, waitFor);

  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy || waiting) return;
    setFailed(undefined);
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
      start(wait);
      field.current?.focus();
      // Someone may have corrected it meanwhile.
      if (field.current?.value !== code) return;
      if (wait === 0) setProblem("codeWrong");
      // After the input has placed its own caret: back to the first cell, so typing it again replaces it.
      queueMicrotask(() => field.current?.setSelectionRange(0, 1));
    } catch (error) {
      // Set up somewhere else meanwhile: nothing is left to ask for.
      const session = await api.session().catch(() => null);
      if (session && session.status !== "setup") setSession(session);
      else setFailed(problemText(error));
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
          {t("setup.codeWhere")} <CopyText value="docker compose logs backend" copyLabel={t("overview.copyAddress")} successLabel={t("login.copied")} errorLabel={t("menu.copyFailed")} />
        </p>
      </div>
      <form className="stack" onSubmit={submit} noValidate>
        {over && !failed && <Alert tone="warning">{t("setup.codeOver")}</Alert>}
        {failed && <Alert tone="danger">{failed}</Alert>}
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
        <NextTry left={left} />
      </form>
      {sampleSetupCode && (
        <p className="meta sampleNote">
          <Badge variant="outline">{t("nav.sample")}</Badge> {t("setup.codeSample")} <CopyText value={sampleSetupCode} copyLabel={t("overview.copyAddress")} successLabel={t("setup.copied")} errorLabel={t("menu.copyFailed")} />
        </p>
      )}
    </>
  );
}
