import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useParams } from "react-router";

import { api, type PageLook } from "../api";
import { DEFAULT_PAGE_LOOK } from "../api/pageLook";
import AnswerView from "../components/AnswerView";
import Failed from "../components/Failed";
import PublicPage from "../components/PublicPage";
import { StartingSpinner } from "../components/Starting";
import { ANSWER_TITLES } from "../joinLinks";
import { useLive } from "../useLive";
import { useTitle } from "../useTitle";

function Answer({ token }: { token: string }) {
  const { t, i18n } = useTranslation();
  const { data: answer, failed, at, again, trying } = useLive(useCallback(() => api.joinAnswer(token), [token]));
  // From the form, until the answer has its own.
  const from = useLocation().state as { look?: PageLook; accent?: string | null } | null;
  const known = answer !== undefined;
  const title = known ? t(ANSWER_TITLES[answer?.status ?? "gone"]) : t("join.answer");
  useTitle(title, answer?.server);

  if (!known && !failed && !from?.look) return <StartingSpinner label={t("join.answerLoading")} />;
  return (
    <PublicPage look={(known ? answer?.look : from?.look) ?? DEFAULT_PAGE_LOOK} accent={known ? answer?.accent : from?.accent}>
      <span role="status" className="sr-only">
        {known && title}
      </span>
      {known ? <AnswerView answer={answer} /> : failed ? <h1 tabIndex={-1}>{title}</h1> : <StartingSpinner label={t("join.answerLoading")} />}
      {failed && (
        <Failed again={again} trying={trying}>
          {answer ? t("statusPage.old", { time: new Date(at).toLocaleTimeString(i18n.resolvedLanguage, { timeStyle: "short" }) }) : undefined}
        </Failed>
      )}
    </PublicPage>
  );
}

/** Where someone who used an invite link of the team sees what became of it. Whoever has the address can open it. */
export default function JoinAnswer() {
  const { token = "" } = useParams();
  return <Answer key={token} token={token} />;
}
