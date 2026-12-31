import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { api } from "../api";
import { DEFAULT_PAGE_LOOK } from "../api/pageLook";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { check } from "../components/beyond/icons/plain";
import Button from "../components/beyond/primitives/button";
import Failed from "../components/Failed";
import Loading, { LoadingForm } from "../components/Loading";
import NoPage from "../components/NoPage";
import Outcome from "../components/Outcome";
import PublicPage from "../components/PublicPage";
import ReportForm from "../components/ReportForm";
import { useLive } from "../useLive";
import { useTitle } from "../useTitle";

function Live({ id }: { id: string }) {
  const { t } = useTranslation();
  // Asked once: nobody loses what they type because an admin switches it off. Sending asks again.
  const { data: page, failed, again, trying } = useLive(useCallback(() => api.reportPage(id), [id]), undefined, null);
  const [end, setEnd] = useState<"sent" | "gone" | null>(null);
  const [by, setBy] = useState("");
  const none = page === null || end === "gone";
  useTitle(none ? t("statusPage.missing") : page ? t("reportPage.heading", { server: page.name }) : t("reportPage.title"));

  if (none) return <NoPage />;
  return (
    <PublicPage look={DEFAULT_PAGE_LOOK} accent={page?.accent}>
      {!page && <h1 tabIndex={-1}>{t("reportPage.title")}</h1>}
      {!page && !failed && (
        <Loading label={t("reportPage.loading")}>
          <LoadingForm count={3} />
        </Loading>
      )}
      {!page && failed && <Failed again={again} trying={trying} />}
      {page && !end && (
        <ReportForm
          id={id}
          page={page}
          by={by}
          onEnd={(how, name) => {
            setBy(name);
            setEnd(how);
          }}
        />
      )}
      {page && end === "sent" && (
        <>
          <Outcome end="sent" icon={<DrawnIcon icon={check} play="off" />} title={t("reportPage.sent")}>
            <p>{t("reportPage.sentHint", { server: page.name })}</p>
          </Outcome>
          <div>
            <Button tone="secondary" onClick={() => setEnd(null)}>
              {t("reportPage.another")}
            </Button>
          </div>
        </>
      )}
    </PublicPage>
  );
}

/** Where players without Discord report someone, once an admin turned it on for the server. */
export default function ReportPage() {
  const { id = "" } = useParams();
  return <Live key={id} id={id} />;
}
