import { useTranslation } from "react-i18next";

import { useParams } from "react-router";

import type { Server } from "../api";
import Loading from "../components/Loading";
import PlayHoursPane, { LoadingPlayHours } from "../components/PlayHoursPane";
import { BannedPane, LoadingPlayers, OnlinePane, ReportsPane, RequestsPane, WhitelistPane } from "../components/PlayerPanes";
import ServerPage from "../components/ServerPage";
import { useCan } from "../store";
import { useTitle } from "../useTitle";

const AskingPane = ({ server }: { server: Server }) => (
  <>
    <RequestsPane server={server} links />
    {server.reports && <ReportsPane server={server} />}
  </>
);

function Lists({ server }: { server: Server }) {
  const { t } = useTranslation();
  const players = useCan(server.id)("players");
  const lists = players ? [AskingPane, OnlinePane, WhitelistPane, BannedPane] : [AskingPane, OnlinePane];
  useTitle(t("players.title"), server.name);
  return (
    <>
      <h1 className="sr-only" tabIndex={-1}>{t("players.title")}</h1>
      <div className="board board--even">
        {lists.map((List, i) => (
          <div key={i} className="column">
            <List server={server} />
          </div>
        ))}
      </div>
      {players && <PlayHoursPane server={server} />}
    </>
  );
}

function LoadingLists() {
  const { t } = useTranslation();
  const players = useCan(useParams().id)("players");
  useTitle(t("players.title"));
  return (
    <>
      <Loading label={t("servers.loading")} className="board board--even">
        <div className="column">
          <LoadingPlayers className="pane--requests" title={t("players.requests")} />
        </div>
        <div className="column">
          <LoadingPlayers title={t("players.online")} />
        </div>
        {players && (
          <>
            <div className="column">
              <LoadingPlayers title={t("players.whitelist")} lines={1} foot />
            </div>
            <div className="column">
              <LoadingPlayers title={t("players.banned")} />
            </div>
          </>
        )}
      </Loading>
      {players && <LoadingPlayHours />}
    </>
  );
}

export default function Players() {
  return <ServerPage loading={<LoadingLists />}>{(server) => <Lists key={server.id} server={server} />}</ServerPage>;
}
