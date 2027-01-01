import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { api } from "../api";
import Alert from "../components/beyond/primitives/alert";
import Skeleton from "../components/beyond/primitives/skeleton";
import FullMap from "../components/FullMap";
import LanguagePicker from "../components/LanguagePicker";
import NoPage from "../components/NoPage";
import ServerTile from "../components/ServerTile";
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

  useEffect(() => {
    if (document.activeElement === document.body) main.current?.focus();
  }, []);

  if (page === null) return <NoPage signIn />;
  return (
    <div className="mapPage">
      <header>
        {page?.icon ? <ServerTile server={page} size="sm" /> : <img src="/specula.svg" alt="" width={24} height={24} />}
        <h1>{page?.name ?? t("map.title")}</h1>
        <span className="headerEnd">
          {import.meta.env.DEV && <DevButton />}
          <LanguagePicker />
        </span>
      </header>
      <main ref={main} className="fullMap" tabIndex={-1} aria-label={t("map.title")}>
        {failed && <Alert tone="danger">{t("statusPage.unreachable")}</Alert>}
        {!page && !failed && <Skeleton role="status" aria-hidden={false} aria-label={t("mapPage.loading")} />}
        {page && <FullMap name={page.name} map={page.map} />}
      </main>
    </div>
  );
}

/** The link to share: for strangers once an admin made it public, before that for people with access. In the app the map is ServerMap. */
export default function MapPage() {
  const { id = "" } = useParams();
  return <Live key={id} id={id} />;
}
