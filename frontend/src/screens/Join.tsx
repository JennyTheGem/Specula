import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { api } from "../api";
import { DEFAULT_PAGE_LOOK } from "../api/pageLook";
import Failed from "../components/Failed";
import JoinForm, { JoinOutcome, type JoinEnd, type OpenInvite } from "../components/JoinForm";
import PublicPage from "../components/PublicPage";
import { StartingSpinner } from "../components/Starting";
import { useLive } from "../useLive";
import { useTitle } from "../useTitle";

function LiveForm({ token, invite, onEnd }: { token: string; invite: OpenInvite; onEnd: (end: JoinEnd) => void }) {
  const { expiresIn } = invite;
  const [left, setLeft] = useState(expiresIn);
  useEffect(() => {
    const until = performance.now() + expiresIn;
    const timer = setInterval(() => setLeft(Math.max(0, until - performance.now())), 1000);
    return () => clearInterval(timer);
  }, [expiresIn]);
  return <JoinForm invite={invite} left={left} onSend={(name, note) => api.requestJoin(token, name, note)} onEnd={onEnd} />;
}

function Invited({ token }: { token: string }) {
  const { t } = useTranslation();
  const { data: invite, failed, again, trying } = useLive(useCallback(() => api.invite(token), [token]), undefined, null);
  const [end, setEnd] = useState<JoinEnd | null>(null);
  const open = invite?.status === "open" ? invite : undefined;
  useTitle(open ? t("join.title", { server: open.server }) : t("join.page"));

  // Where the form goes is not known yet.
  if (!invite && !failed) return <StartingSpinner label={t("join.loading")} />;
  const over = end ?? (invite && invite.status !== "open" ? invite.status : null);
  return (
    <PublicPage look={open?.page.look ?? DEFAULT_PAGE_LOOK} accent={open?.accent}>
      {failed && (
        <>
          <h1 tabIndex={-1}>{t("join.page")}</h1>
          <Failed again={again} trying={trying} />
        </>
      )}
      {over && <JoinOutcome key={over} end={over} invite={open} />}
      {open && !over && <LiveForm token={token} invite={open} onEnd={setEnd} />}
    </PublicPage>
  );
}

/** Where /whitelist in Discord leads. Open to everyone who has a link. */
export default function Join() {
  const { token = "" } = useParams();
  // Another link starts over.
  return <Invited key={token} token={token} />;
}
