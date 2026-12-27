import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";

import { api } from "../api";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { arrowLeft } from "../components/beyond/icons/plain";
import Alert from "../components/beyond/primitives/alert";
import Button from "../components/beyond/primitives/button";
import Skeleton from "../components/beyond/primitives/skeleton";
import LanguagePicker from "../components/LanguagePicker";
import MapFrame from "../components/MapFrame";
import NoPage from "../components/NoPage";
import { DevButton } from "../dev/DevParts";
import { useGiveAccent } from "../publicAccent";
import { useLive } from "../useLive";
import { useTitle } from "../useTitle";
import "./mapPage.css";

function Live({ id }: { id: string }) {
  const { t } = useTranslation();
  const main = useRef<HTMLElement>(null);
  const { data: page, failed } = useLive(useCallback(() => api.map(id), [id]));
  useGiveAccent(page?.accent);
  useTitle(page?.name, t("map.title"));

  // The link that led here is gone, or the map that had the focus.
  const shown = page && page.map;
  useEffect(() => {
    if (document.activeElement === document.body) main.current?.focus();
  }, [shown]);

  if (page === null) return <NoPage signIn />;
  return (
    <div className="mapPage">
      <header>
        {page?.member ? (
          <Button shape="square" tone="ghost" icon={<DrawnIcon icon={arrowLeft} />} label={t("mapPage.back")} asChild>
            <Link to={`/servers/${id}`} />
          </Button>
        ) : (
          <img src="/specula.svg" alt="" width={24} height={24} />
        )}
        <h1>{page?.name ?? t("map.title")}</h1>
        <span className="headerEnd">
          {import.meta.env.DEV && <DevButton />}
          <LanguagePicker />
        </span>
      </header>
      <main ref={main} tabIndex={-1} aria-label={t("map.title")}>
        {failed && <Alert tone="danger">{t("statusPage.unreachable")}</Alert>}
        {!page && !failed && <Skeleton role="status" aria-hidden={false} aria-label={t("mapPage.loading")} />}
        {page && (page.map ? <MapFrame name={page.name} src={page.map} /> : <p>{t("mapPage.off")}</p>)}
      </main>
    </div>
  );
}

/** For everyone who can see the server, and for strangers once an admin made it public. */
export default function MapPage() {
  const { id = "" } = useParams();
  return <Live key={id} id={id} />;
}
