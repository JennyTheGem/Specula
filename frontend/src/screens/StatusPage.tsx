import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { api } from "../api";
import { DEFAULT_PAGE_LOOK } from "../api/pageLook";
import Failed from "../components/Failed";
import NoPage from "../components/NoPage";
import PublicPage from "../components/PublicPage";
import StatusView, { StatusFailed, StatusLoading } from "../components/StatusView";
import { useLive } from "../useLive";
import { useTitle } from "../useTitle";

function Live({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const { data: status, failed, at, again, trying } = useLive(useCallback(() => api.status(id), [id]));
  useTitle(status?.name ?? t("statusPage.title"));
  if (status === null) return <NoPage />;
  return (
    <PublicPage full look={status?.look ?? DEFAULT_PAGE_LOOK} accent={status?.accent}>
      {status ? (
        <StatusView id={id} status={status} />
      ) : failed ? (
        <StatusFailed>
          <Failed again={again} trying={trying}>
            {t("statusPage.unreachable")}
          </Failed>
        </StatusFailed>
      ) : (
        <StatusLoading />
      )}
      {status && failed && (
        <div className="statusOld">
          <Failed again={again} trying={trying}>
            {t("statusPage.old", { time: new Date(at).toLocaleTimeString(i18n.resolvedLanguage, { timeStyle: "short" }) })}
          </Failed>
        </div>
      )}
    </PublicPage>
  );
}

/** Open to everyone once an admin turned it on for the server. */
export default function StatusPage() {
  const { id = "" } = useParams();
  return <Live key={id} id={id} />;
}
