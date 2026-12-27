import { useEffect, useRef, useState, type ReactNode, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { api, type Invite } from "../api";
import Alert from "../components/beyond/primitives/alert";
import Avatar from "../components/beyond/primitives/avatar";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { check, hourglass, link } from "../components/beyond/icons/plain";
import Button from "../components/beyond/primitives/button";
import Field from "../components/beyond/primitives/field";
import Input from "../components/beyond/primitives/input";
import Skeleton from "../components/beyond/primitives/skeleton";
import Textarea from "../components/beyond/primitives/textarea";
import Gate from "../components/Gate";
import { isPlayerName } from "../playerName";
import { useTitle } from "../useTitle";

type Open = Extract<Invite, { status: "open" }>;
type End = "sent" | "expired" | "used";

function Outcome({ end, server }: { end: End; server?: string }) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const icon: Record<End, ReactNode> = { sent: <DrawnIcon icon={check} />, expired: <DrawnIcon icon={hourglass} dashed />, used: <DrawnIcon icon={link} dashed /> };
  return (
    <div className="outcome" data-end={end}>
      <span className="outcome__icon">{icon[end]}</span>
      <h1 ref={heading} tabIndex={-1}>
        {t(`join.${end}`)}
      </h1>
      <p>{end === "sent" ? t("join.sentHint", { server }) : t("join.again")}</p>
    </div>
  );
}

function JoinForm({ token, invite, onEnd }: { token: string; invite: Open; onEnd: (end: End) => void }) {
  const { t } = useTranslation();
  const { server, discord, expiresIn } = invite;
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [left, setLeft] = useState(expiresIn);

  useEffect(() => {
    const until = performance.now() + expiresIn;
    const timer = setInterval(() => setLeft(Math.max(0, until - performance.now())), 1000);
    return () => clearInterval(timer);
  }, [expiresIn]);

  // While it sends, the answer decides.
  useEffect(() => {
    if (left <= 0 && !busy) onEnd("expired");
  }, [left, busy, onEnd]);

  const send = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const player = name.trim();
    const input = event.currentTarget.elements.namedItem("player");
    const refuse = (message: string) => {
      setError(message);
      if (input instanceof HTMLElement) input.focus();
    };
    if (!isPlayerName(player)) return refuse(t("players.nameError"));
    setBusy(true);
    setFailed(false);
    try {
      const answer = await api.requestJoin(token, player, note.trim());
      if (answer !== "listed") return onEnd(answer);
      refuse(t("players.already", { name: player }));
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };

  const seconds = Math.ceil(left / 1000);
  return (
    <>
      <div className="joinHead">
        <Avatar name={server} shape="rounded" size="lg" decorative />
        <h1>{t("join.title", { server })}</h1>
        <p>{t("join.hint", { discord })}</p>
      </div>
      <form className="stack" onSubmit={send} noValidate>
        {failed && <Alert tone="danger">{t("login.failed")}</Alert>}
        <Field label={t("players.addLabel")} hint={error ? undefined : t("join.nameHint")} error={error || undefined}>
          <Input
            name="player"
            autoFocus
            value={name}
            maxLength={16}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            onChange={(e) => {
              setName(e.target.value);
              setError("");
            }}
          />
        </Field>
        <Field label={t("join.note")} hint={t("join.noteHint")}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} minRows={3} maxRows={6} remainingLabel={(count) => t("join.remaining", { count })} />
        </Field>
        <Button type="submit" tone="solid" size="lg" fullWidth status={busy ? "loading" : "idle"}>
          {t("join.send")}
        </Button>
      </form>
      <p className="meta" role="timer">
        {t("join.left", { time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` })}
      </p>
    </>
  );
}

/** Where /whitelist in Discord leads. Open to everyone who has a link. */
export default function Join() {
  const { t } = useTranslation();
  const { token = "" } = useParams();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [end, setEnd] = useState<End | null>(null);
  const [failed, setFailed] = useState(false);
  const server = invite?.status === "open" ? invite.server : undefined;
  useTitle(server ? t("join.title", { server }) : t("join.page"));

  useEffect(() => {
    let current = true;
    api.invite(token).then(
      (found) => current && setInvite(found),
      () => current && setFailed(true),
    );
    return () => {
      current = false;
    };
  }, [token]);

  const over = end ?? (invite && invite.status !== "open" ? invite.status : null);
  return (
    <Gate>
      {failed && (
        <>
          <h1>{t("join.page")}</h1>
          <Alert tone="danger">{t("login.failed")}</Alert>
        </>
      )}
      {!invite && !failed && <Skeleton role="status" aria-hidden={false} aria-label={t("join.loading")} />}
      {over && <Outcome key={over} end={over} server={server} />}
      {invite?.status === "open" && !over && <JoinForm token={token} invite={invite} onEnd={setEnd} />}
    </Gate>
  );
}
