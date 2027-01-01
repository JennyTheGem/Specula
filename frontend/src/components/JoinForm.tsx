import { useEffect, useRef, useState, type ReactNode, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { ApiError, type Api, type Invite } from "../api";
import { MAX_NOTE, ownText, tidyNote, type JoinText } from "../api/joinPage";
import { isPlayerName } from "../playerName";
import Alert from "./beyond/primitives/alert";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { check, hourglass, link } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import Field from "./beyond/primitives/field";
import Textarea from "./beyond/primitives/textarea";
import Outcome from "./Outcome";
import PlayerNameInput from "./PlayerNameInput";
import ServerTile from "./ServerTile";

export type OpenInvite = Extract<Invite, { status: "open" }>;
export type JoinEnd = "sent" | "expired" | "used";

/** The server's own text in the reader's language, or null for Specula's. */
function useOwnText(invite?: OpenInvite) {
  const { i18n } = useTranslation();
  const texts = invite?.page.texts[i18n.resolvedLanguage === "de" ? "de" : "en"];
  return (key: JoinText) => (invite && texts ? ownText(texts[key], invite.server, invite.discord) : null);
}

export function JoinOutcome({ end, invite }: { end: JoinEnd; invite?: OpenInvite }) {
  const { t } = useTranslation();
  const own = useOwnText(invite);
  const icon: Record<JoinEnd, ReactNode> = { sent: <DrawnIcon icon={check} play="off" />, expired: <DrawnIcon icon={hourglass} dashed />, used: <DrawnIcon icon={link} dashed /> };
  // A link that is over does not say which kind it was.
  const again = t(!invite ? "join.again" : invite.discord === null ? "join.againLink" : "join.againDiscord");
  return (
    <Outcome end={end} icon={icon[end]} title={t(`join.${end}`)}>
      <p className="ownText">{end === "sent" ? (own("sent") ?? t("join.sentHint", { server: invite?.server })) : again}</p>
    </Outcome>
  );
}

type Props = {
  invite: OpenInvite;
  /** How long the link still works, in ms. It only goes down for one from Discord. */
  left: number;
  onSend: (name: string, note: string) => ReturnType<Api["requestJoin"]>;
  onEnd: (end: JoinEnd | { answer: string }) => void;
  /** Shown inside the settings, which are a form already: no form of its own, and it takes no focus. */
  preview?: boolean;
};

export default function JoinForm({ invite, left, onSend, onEnd, preview }: Props) {
  const { t } = useTranslation();
  const own = useOwnText(invite);
  const { server, accent, icon, discord, direct, page } = invite;
  const [name, setName] = useState(invite.player ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [noNote, setNoNote] = useState(false);
  // The server can ask for one since this page was opened.
  const [asked, setAsked] = useState(false);
  const needed = asked || page.note === "required";
  const noteField = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);

  const counts = discord !== null;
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
    const refuseNote = () => {
      flushSync(() => {
        setAsked(true);
        setNoNote(true);
      });
      noteField.current?.focus();
    };
    const missing = needed && !tidyNote(note);
    if (!isPlayerName(player)) {
      setNoNote(missing);
      return refuse(t("players.nameError"));
    }
    // A server can stop asking for one since, a link of the team keeps its own.
    if (missing && !counts) return refuseNote();
    setBusy(true);
    setNoNote(false);
    setFailed(false);
    setFull(false);
    try {
      const answer = await onSend(player, note.trim());
      if (answer === "later") setFull(true);
      else if (answer === "note") refuseNote();
      else if (answer === "listed" || answer === "refused") refuse(answer === "listed" ? t("players.already", { name: player }) : t(direct ? "join.refusedDirect" : "join.refused"));
      else return onEnd(answer);
    } catch (error) {
      const code = error instanceof ApiError ? error.code : null;
      if (code === "noSuchPlayer") refuse(t("account.playerUnknown", { name: player }));
      else if (code === "wait") setFull(true);
      else setFailed(true);
    }
    setBusy(false);
  };

  const seconds = Math.ceil(left / 1000);
  const fields = (
    <>
      {(failed || full) && <Alert tone="danger">{t(full ? "join.later" : "login.failed")}</Alert>}
      <Field label={t("players.addLabel")} hint={error ? undefined : t("join.nameHint")} error={error || undefined}>
        <PlayerNameInput
          name="player"
          autoFocus={!preview}
          // Both fields wait, so the answer is about what stands there.
          readOnly={busy}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError("");
          }}
        />
      </Field>
      {(needed || page.note !== "off") && (
        <Field label={own("question") ?? t("join.note")} hint={noNote ? undefined : own("question") ? t(needed ? "joinPage.notes.required" : "joinPage.notes.optional") : t(needed ? "join.noteNeeded" : "join.noteHint")} error={noNote ? t("join.noteMissing") : undefined}>
          <Textarea
            ref={noteField}
            required={needed}
            readOnly={busy}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setNoNote(false);
            }}
            maxLength={MAX_NOTE}
            minRows={3}
            maxRows={6}
            remainingLabel={(count) => t("join.remaining", { count })}
          />
        </Field>
      )}
      <Button type={preview ? "button" : "submit"} tone="solid" size="lg" fullWidth status={busy ? "loading" : "idle"}>
        {direct ? t("join.enter") : (own("button") ?? t("join.send"))}
      </Button>
    </>
  );
  return (
    <>
      <div className="joinHead">
        <ServerTile server={{ name: server, accent, icon }} size="lg" />
        <h1>{own("heading") ?? t("join.title", { server })}</h1>
        <p className="ownText">{own("intro") ?? (counts ? t("join.hint", { discord }) : t("join.hintLink"))}</p>
      </div>
      {preview ? <div className="stack">{fields}</div> : <form className="stack" onSubmit={send} noValidate>{fields}</form>}
      {counts ? (
        <p className="meta" role="timer">
          {t("join.left", { time: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}` })}
        </p>
      ) : (
        <p className="meta">{t(direct ? "join.nextDirect" : "join.nextAsks")}</p>
      )}
    </>
  );
}
