import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { api, type PublicStatus } from "../api";
import { happenedAt } from "../clock";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { compass, flag, fullscreen, server as serverIcon, wrench } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import ListRow from "./beyond/primitives/listRow";
import RelativeTime from "./beyond/primitives/relativeTime";
import Skeleton from "./beyond/primitives/skeleton";
import CopyText from "./beyond/text/copyText";
import MapFrame from "./MapFrame";
import Pane from "./Pane";
import PlayerFace from "./PlayerFace";
import ServerTile from "./ServerTile";
import UptimeChart from "./UptimeChart";
import "./loading.css";
import "./statusView.css";

/** Its parts go by what is in the status. In the order a player needs them on a phone. */
export default function StatusView({ id, status, preview }: { id: string; status: PublicStatus; preview?: boolean }) {
  const { t, i18n } = useTranslation();
  const { name, accent, icon, online, maintenance, texts, players, since, address, version, names, uptime, map, mapPage, join, report } = status;
  const own = texts[i18n.resolvedLanguage === "de" ? "de" : "en"];
  const fill = (text: string) => text.replaceAll("{server}", () => name);
  const named = t(maintenance ? "maintenance.isOn" : online ? "statusPage.nameOnline" : "statusPage.nameOffline", { name });
  const heading = useRef<HTMLHeadingElement>(null);
  // The preview's time is this device's own.
  const at = useMemo(() => (since === undefined || preview ? since : happenedAt(since)), [since, preview]);
  // The link that led here is gone, or the map that had the focus.
  useEffect(() => {
    if (!preview && document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [map, preview]);
  const enter = address !== undefined || version !== undefined || join !== undefined;
  const bare = !names && !uptime && map === undefined && !mapPage;

  return (
    <div className="statusView" data-enter={enter || undefined} data-names={names ? "" : undefined} data-map={map === undefined ? undefined : ""} data-bare={bare ? "" : undefined}>
      <section className="statusLead" data-online={online && !maintenance}>
        {icon ? (
          <ServerTile server={{ name, accent, icon }} size="lg" status={online && !maintenance ? "online" : undefined} />
        ) : (
          <span className="outcome__icon">
            {maintenance ? <DrawnIcon icon={wrench} play="off" /> : <DrawnIcon icon={serverIcon} filled={online} dashed={!online} play="off" />}
          </span>
        )}
        <div>
          <h1 ref={heading} tabIndex={-1}>
            {fill(own.heading) || name}
          </h1>
          <p className="statusLead__state">
            <strong>{own.heading ? named : t(maintenance ? "maintenance.title" : online ? "state.online" : "state.offline")}</strong>
            {players && <span>{t("statusPage.playing", { ...players, count: players.online })}</span>}
          </p>
          {/* It keeps its line when there is nothing to say, so a change of state moves nothing. */}
          <p className="statusLead__more">
            {maintenance ? (
              t(online ? "maintenance.public" : "maintenance.publicOff")
            ) : !online ? (
              t("statusPage.cannotJoin")
            ) : at !== undefined ? (
              <>
                {t("since.online")} <RelativeTime date={at} />
              </>
            ) : null}
          </p>
          {own.intro && <p className="ownText">{fill(own.intro)}</p>}
          {report && (
            <Button className="statusLead__report" size="sm" tone="ghost" icon={<DrawnIcon icon={flag} />} asChild>
              <Link to={`/report/${id}`}>{t("statusPage.report")}</Link>
            </Button>
          )}
        </div>
        <span role="status" className="sr-only">
          {named}
        </span>
      </section>
      {enter && (
        <section className="statusEnter">
          <h2>{t("statusPage.join")}</h2>
          {address !== undefined && (
            <CopyText className="statusEnter__address" value={address} mono={false} copyLabel={t("overview.copyAddress")} successLabel={t("overview.copied")} errorLabel={t("overview.copyFailed")} />
          )}
          {version !== undefined && <p className="selectable">{t("statusPage.minecraft", { version })}</p>}
          {join?.whitelist && <p>{t("statusPage.joinHint")}</p>}
          {join?.discord && (
            <Button tone="primary" href={join.discord} external newTabLabel={t("statusPage.newTab")}>
              {t("statusPage.discord")}
            </Button>
          )}
        </section>
      )}
      {names && (
        <Pane
          className="statusNames"
          title={t("players.online")}
          list={
            names.length > 0 && (
              <ListRow.Group>
                {names.map((player) => (
                  <ListRow key={player} className="playerRow" title={player} leading={<PlayerFace name={player} src={api.face(player)} />} />
                ))}
              </ListRow.Group>
            )
          }
        >
          {names.length === 0 && <p className="pane__empty">{t("players.noneOnline")}</p>}
        </Pane>
      )}
      {uptime && <UptimeChart days={uptime} accent={accent} />}
      {(map !== undefined || mapPage) && (
        <Pane
          className="statusMap"
          title={t("map.title")}
          action={
            mapPage && (
              <Button size="sm" tone="ghost" icon={<DrawnIcon icon={fullscreen} />} asChild>
                <Link to={`/map/${id}`}>{t("map.open")}</Link>
              </Button>
            )
          }
        >
          {map && <MapFrame name={name} src={map} />}
          {map === null && (
            <p className="statusMap__off">
              <DrawnIcon icon={compass} dashed play="off" />
              {t("map.off")}
            </p>
          )}
        </Pane>
      )}
    </div>
  );
}

/** The parts nearly every page has, in their places. */
export function StatusLoading() {
  const { t } = useTranslation();
  return (
    <div className="statusView loadingLook" data-enter role="status" aria-label={t("statusPage.loading")}>
      <section className="statusLead">
        <Skeleton className="outcome__icon" />
        <div>
          <Skeleton className="statusLead__name" shape="text" />
          <Skeleton className="statusLead__state" shape="text" />
          <Skeleton className="statusLead__more" shape="text" />
        </div>
      </section>
      <section className="statusEnter">
        <Skeleton shape="text" />
        <Skeleton className="statusEnter__address" shape="text" />
        <Skeleton shape="text" />
      </section>
      <section className="uptime">
        <Skeleton shape="text" />
        <Skeleton className="uptime__blank" />
        <Skeleton shape="text" />
      </section>
    </div>
  );
}

/** Nothing is known yet, or not any more. */
export function StatusFailed({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="statusView">
      <section className="statusLead">
        <span className="outcome__icon">
          <DrawnIcon icon={serverIcon} dashed play="off" />
        </span>
        <div>
          <h1>{t("statusPage.title")}</h1>
          {children}
        </div>
      </section>
    </div>
  );
}
