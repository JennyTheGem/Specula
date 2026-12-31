import { useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { holdFocus } from "../actions";
import { api, type JoinAnswer } from "../api";
import { ownText } from "../api/joinPage";
import { ANSWER_TITLES } from "../joinLinks";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { linkOff } from "./beyond/icons/plain";
import CopyText from "./beyond/text/copyText";
import PlayerFace from "./PlayerFace";
import ServerTile from "./ServerTile";

function Address({ address }: { address: string }) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  // It leaves when it is no longer true, with the focus on its button.
  useLayoutEffect(() => {
    const node = root.current;
    return () => {
      if (node?.contains(document.activeElement)) requestAnimationFrame(holdFocus(node));
    };
  }, []);
  return (
    <div ref={root}>
      <CopyText className="answerAddress" value={address} mono={false} copyLabel={t("overview.copyAddress")} successLabel={t("overview.copied")} errorLabel={t("overview.copyFailed")} />
    </div>
  );
}

/** What became of someone who used an invite link of the team. null says nothing about any server. */
export default function AnswerView({ answer, preview }: { answer: JoinAnswer | null; preview?: boolean }) {
  const { t, i18n } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  // The form that led here is gone. A later change leaves the focus where it is.
  useEffect(() => {
    if (!preview) heading.current?.focus();
  }, [preview]);
  const own = answer?.status === "waiting" ? ownText(answer.sent[i18n.resolvedLanguage === "de" ? "de" : "en"], answer.server, null) : null;

  return (
    <>
      <div className="joinHead">
        {answer ? (
          <p className="answerServer">
            <ServerTile server={{ name: answer.server, accent: answer.accent, icon: answer.icon }} size="lg" />
            {answer.server}
          </p>
        ) : (
          <span className="outcome__icon">
            <DrawnIcon icon={linkOff} dashed />
          </span>
        )}
        <h1 key="title" ref={heading} tabIndex={-1}>
          {t(ANSWER_TITLES[answer?.status ?? "gone"])}
        </h1>
        {answer && (
          <p className="answerPlayer">
            <PlayerFace name={answer.player} src={api.face(answer.player)} />
            <span>
              <span className="sr-only">{t("players.addLabel")}: </span>
              <span className="selectable">{answer.player}</span>
            </span>
          </p>
        )}
      </div>
      <div className="stack">
        {!answer && <p>{t("join.goneHint")}</p>}
        {answer?.status === "waiting" && (
          <>
            <p className="ownText">{own ?? t("join.sentLinkHint", { server: answer.server })}</p>
            <p>{t("join.keep")}</p>
          </>
        )}
        {answer?.status === "declined" && <p>{t("join.declinedHint", { server: answer.server })}</p>}
        {answer?.status === "accepted" && (
          <>
            <p>{t(answer.maintenance ? "join.joinedLater" : "join.joinedHint")}</p>
            <Address address={answer.address} />
          </>
        )}
      </div>
    </>
  );
}
