import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";

import { api, type PublicStatus } from "../api";
import { DEFAULT_PAGE_LOOK } from "../api/pageLook";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { fullscreen, server as serverIcon, wrench } from "../components/beyond/icons/plain";
import Alert from "../components/beyond/primitives/alert";
import Button from "../components/beyond/primitives/button";
import ListRow from "../components/beyond/primitives/listRow";
import RelativeTime from "../components/beyond/primitives/relativeTime";
import Skeleton from "../components/beyond/primitives/skeleton";
import CopyText from "../components/beyond/text/copyText";
import MapFrame from "../components/MapFrame";
import NoPage from "../components/NoPage";
import PlayerFace from "../components/PlayerFace";
import PublicPage from "../components/PublicPage";
import { useLive } from "../useLive";
import { useTitle } from "../useTitle";
import "./statusPage.css";

function Status({ id, status }: { id: string; status: PublicStatus }) {
  const { t, i18n } = useTranslation();
  const { name, online, maintenance, texts, players, since, address, version, names, map, mapPage, join } = status;
  const own = texts[i18n.resolvedLanguage === "de" ? "de" : "en"];
  const fill = (text: string) => text.replaceAll("{server}", () => name);
  const named = t(maintenance ? "maintenance.isOn" : online ? "statusPage.nameOnline" : "statusPage.nameOffline", { name });
  const heading = useRef<HTMLHeadingElement>(null);
  // The link that led here is gone, or the map that had the focus.
  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [map]);
  return (
    <>
      <div className="statusHead">
        <h1 ref={heading} tabIndex={-1}>
          {fill(own.heading) || name}
        </h1>
        {own.intro && <p className="ownText">{fill(own.intro)}</p>}
      </div>
      <div className="statusState" data-online={online && !maintenance}>
        <span className="outcome__icon">
          {maintenance ? <DrawnIcon icon={wrench} play="off" /> : <DrawnIcon icon={serverIcon} filled={online} dashed={!online} play="off" />}
        </span>
        <div>
          <strong>{own.heading ? named : t(maintenance ? "maintenance.title" : online ? "state.online" : "state.offline")}</strong>
          {maintenance && <p className="meta">{t(online ? "maintenance.public" : "maintenance.publicOff")}</p>}
          {since !== undefined && (
            <p className="meta">
              {t("since.online")} <RelativeTime date={since} />
            </p>
          )}
        </div>
        <span role="status" className="sr-only">
          {named}
        </span>
      </div>
      {(players || address || version) && (
        <dl className="statusFacts">
          {players && (
            <>
              <dt>{t("players.title")}</dt>
              <dd>{t("statusPage.playersValue", players)}</dd>
            </>
          )}
          {address && (
            <>
              <dt>{t("overview.address")}</dt>
              <dd>
                <CopyText value={address} mono={false} copyLabel={t("overview.copyAddress")} successLabel={t("overview.copied")} errorLabel={t("overview.copyFailed")} />
              </dd>
            </>
          )}
          {version && (
            <>
              <dt>{t("overview.version")}</dt>
              <dd className="selectable">{version}</dd>
            </>
          )}
        </dl>
      )}
      {names && (
        <section className="statusPart">
          <h2>{t("players.online")}</h2>
          {names.length === 0 && <p>{t("players.noneOnline")}</p>}
          <ListRow.Group>
            {names.map((player) => (
              <ListRow key={player} className="playerRow" title={player} leading={<PlayerFace name={player} src={api.face(player)} />} />
            ))}
          </ListRow.Group>
        </section>
      )}
      {(map !== undefined || mapPage) && (
        <section className="statusPart">
          <h2>{t("map.title")}</h2>
          {map && <MapFrame name={name} src={map} />}
          {map === null && <p>{t("map.off")}</p>}
          {mapPage && (
            <Button tone="secondary" icon={<DrawnIcon icon={fullscreen} />} asChild>
              <Link to={`/map/${id}`}>{t("map.open")}</Link>
            </Button>
          )}
        </section>
      )}
      {join && (
        <section className="statusPart">
          <h2>{t("statusPage.join")}</h2>
          {join.whitelist && <p>{t("statusPage.joinHint")}</p>}
          {join.discord && (
            <Button tone="primary" href={join.discord} external newTabLabel={t("statusPage.newTab")}>
              {t("statusPage.discord")}
            </Button>
          )}
        </section>
      )}
    </>
  );
}

function Live({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const { data: status, failed, at } = useLive(useCallback(() => api.status(id), [id]));
  useTitle(status?.name ?? t("statusPage.title"));
  if (status === null) return <NoPage />;
  // Where the panel goes is not known yet.
  if (!status && !failed) return <Skeleton className="loadingPage" role="status" aria-hidden={false} aria-label={t("statusPage.loading")} />;
  return (
    <PublicPage look={status?.look ?? DEFAULT_PAGE_LOOK} accent={status?.accent}>
      {!status && <h1>{t("statusPage.title")}</h1>}
      {failed && (
        <Alert tone="danger">
          {status ? t("statusPage.old", { time: new Date(at).toLocaleTimeString(i18n.resolvedLanguage, { timeStyle: "short" }) }) : t("statusPage.unreachable")}
        </Alert>
      )}
      {status && <Status id={id} status={status} />}
    </PublicPage>
  );
}

/** Open to everyone once an admin turned it on for the server. */
export default function StatusPage() {
  const { id = "" } = useParams();
  return <Live key={id} id={id} />;
}
