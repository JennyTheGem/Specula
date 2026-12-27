import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { api, type Invite } from "../api";
import { DEFAULT_PAGE_LOOK } from "../api/pageLook";
import Alert from "../components/beyond/primitives/alert";
import Skeleton from "../components/beyond/primitives/skeleton";
import JoinForm, { JoinOutcome, type JoinEnd, type OpenInvite } from "../components/JoinForm";
import PublicPage from "../components/PublicPage";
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

/** Where /whitelist in Discord leads. Open to everyone who has a link. */
export default function Join() {
  const { t } = useTranslation();
  const { token = "" } = useParams();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [end, setEnd] = useState<JoinEnd | null>(null);
  const [failed, setFailed] = useState(false);
  const open = invite?.status === "open" ? invite : undefined;
  useTitle(open ? t("join.title", { server: open.server }) : t("join.page"));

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

  // Where the form goes is not known yet.
  if (!invite && !failed) return <Skeleton className="loadingPage" role="status" aria-hidden={false} aria-label={t("join.loading")} />;
  const over = end ?? (invite && invite.status !== "open" ? invite.status : null);
  return (
    <PublicPage look={open?.page.look ?? DEFAULT_PAGE_LOOK} accent={open?.accent}>
      {failed && (
        <>
          <h1>{t("join.page")}</h1>
          <Alert tone="danger">{t("login.failed")}</Alert>
        </>
      )}
      {over && <JoinOutcome key={over} end={over} invite={open} />}
      {open && !over && <LiveForm token={token} invite={open} onEnd={setEnd} />}
    </PublicPage>
  );
}
