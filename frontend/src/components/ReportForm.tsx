import { useLayoutEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { api, type PublicReportPage, type TypedReport } from "../api";
import { isPlayerName } from "../playerName";
import { isReportText, MAX_REPORT, tidyReport } from "../reports";
import Alert from "./beyond/primitives/alert";
import Button from "./beyond/primitives/button";
import Field from "./beyond/primitives/field";
import Textarea from "./beyond/primitives/textarea";
import PlayerNameInput from "./PlayerNameInput";
import ServerTile from "./ServerTile";

const FIELDS = ["by", "player", "text"] as const;
type Name = (typeof FIELDS)[number];
const isRight: Record<Name, (value: string) => boolean> = { by: isPlayerName, player: isPlayerName, text: isReportText };

type Props = {
  id: string;
  page: PublicReportPage;
  /** Their own name, typed for the report before. */
  by: string;
  onEnd: (end: "sent" | "gone", by: string) => void;
};

export default function ReportForm({ id, page: { name: server, accent, icon }, by, onEnd }: Props) {
  const { t } = useTranslation();
  const [values, setValues] = useState<TypedReport>({ by, player: "", text: "" });
  const [wrong, setWrong] = useState<readonly Name[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<"later" | "failed" | null>(null);

  const button = useRef<HTMLElement>(null);
  const sentFrom = useRef<Element>(null);
  // On a small phone the note pushes the button below the edge. Whoever went on to a field meanwhile stays there.
  useLayoutEffect(() => {
    const now = document.activeElement;
    if (problem && (now === sentFrom.current || !now?.matches("input, textarea"))) button.current?.scrollIntoView?.({ block: "nearest" });
  }, [problem]);

  const change = (name: Name, value: string) => {
    setValues((now) => ({ ...now, [name]: value }));
    setWrong((now) => now.filter((other) => other !== name));
  };

  const send = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const report = { by: values.by.trim(), player: values.player.trim(), text: tidyReport(values.text) };
    const bad = FIELDS.filter((name) => !isRight[name](report[name]));
    setWrong(bad);
    if (bad.length > 0) {
      const first = event.currentTarget.elements.namedItem(bad[0]);
      if (first instanceof HTMLElement) first.focus();
      return;
    }
    sentFrom.current = document.activeElement;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api.report(id, report);
      if (answer !== "later") return onEnd(answer, report.by);
      setProblem("later");
    } catch {
      setProblem("failed");
    }
    setBusy(false);
  };

  const nameField = (name: "by" | "player") => (
    <Field label={t(`reportPage.${name}`)} hint={wrong.includes(name) ? undefined : t(`reportPage.${name}Hint`)} error={wrong.includes(name) ? t("players.nameError") : undefined}>
      <PlayerNameInput name={name} autoFocus={name === (by ? "player" : "by")} value={values[name]} onChange={(e) => change(name, e.target.value)} />
    </Field>
  );

  return (
    <>
      <div className="joinHead">
        <ServerTile server={{ name: server, accent, icon }} size="lg" />
        <h1>{t("reportPage.heading", { server })}</h1>
        <p>{t("reportPage.intro")}</p>
      </div>
      <form className="stack" onSubmit={send} noValidate>
        {nameField("by")}
        {nameField("player")}
        <Field label={t("reportPage.text")} hint={wrong.includes("text") ? undefined : t("reportPage.textHint")} error={wrong.includes("text") ? t("reportPage.textError") : undefined}>
          <Textarea name="text" value={values.text} onChange={(e) => change("text", e.target.value)} maxLength={MAX_REPORT} minRows={4} maxRows={10} remainingLabel={(count) => t("join.remaining", { count })} />
        </Field>
        {/* Beside the button, the top of the form can be out of sight on a phone. */}
        {problem && <Alert tone="danger">{t(problem === "later" ? "reportPage.later" : "login.failed")}</Alert>}
        <Button ref={button} type="submit" tone="solid" size="lg" fullWidth status={busy ? "loading" : "idle"}>
          {t("reportPage.send")}
        </Button>
      </form>
    </>
  );
}
