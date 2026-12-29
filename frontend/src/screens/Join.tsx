import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";

import { api } from "../api";
import { DEFAULT_PAGE_LOOK } from "../api/pageLook";
import Failed from "../components/Failed";
import JoinForm, { JoinOutcome, type JoinEnd, type OpenInvite } from "../components/JoinForm";
import PublicPage from "../components/PublicPage";
import { StartingSpinner } from "../components/Starting";
import { useLive } from "../useLive";
import { useTitle } from "../useTitle";

function LiveForm({ token, invite, onEnd }: { token: string; invite: OpenInvite; onEnd: (end: JoinEnd | { answer: string }) => void }) {
  const { expiresIn, discord } = invite;
  const [left, setLeft] = useState(expiresIn);
  useEffect(() => {
    if (discord === null) return;
    const until = performance.now() + expiresIn;
    const timer = setInterval(() => setLeft(Math.max(0, until - performance.now())), 1000);
    return () => clearInterval(timer);
  }, [expiresIn, discord]);
  return <JoinForm invite={invite} left={left} onSend={(name, note) => api.requestJoin(token, name, note)} onEnd={onEnd} />;
}

function Invited({ token }: { token: string }) {
  const { t } = useTranslation();
  const { data: invite, failed, again, trying } = useLive(useCallback(() => api.invite(token), [token]), undefined, null);
  const [end, setEnd] = useState<JoinEnd | null>(null);
  const navigate = useNavigate();
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const open = invite?.status === "open" ? invite : undefined;
  useTitle(open ? t("join.title", { server: open.server }) : t("join.page"));

  const finish = useCallback(
    (how: JoinEnd | { answer: string }) => {
      if (typeof how === "string") return setEnd(how);
      // Back does not lead to the used form. The look saves the next page a blank moment.
      if (here.current) void navigate(`/join/answer/${how.answer}`, { replace: true, state: { look: open?.page.look, accent: open?.accent } });
    },
    [navigate, open],
  );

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
      {open && !over && <LiveForm token={token} invite={open} onEnd={finish} />}
    </PublicPage>
  );
}

/** Where /whitelist in Discord and the invite links of the team lead. Open to everyone who has a link. */
export default function Join() {
  const { token = "" } = useParams();
  // Another link starts over.
  return <Invited key={token} token={token} />;
}
