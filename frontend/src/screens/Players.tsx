import { useTranslation } from "react-i18next";

import { useParams } from "react-router";

import type { Server } from "../api";
import Skeleton from "../components/beyond/primitives/skeleton";
import Loading, { LoadingPane } from "../components/Loading";
import OperatorsPane from "../components/OperatorsPane";
import PlayHoursPane, { LoadingPlayHours } from "../components/PlayHoursPane";
import { BannedPane, LoadingPlayers, OnlinePane, ReportsPane, RequestsPane, WhitelistPane } from "../components/PlayerPanes";
import ServerPage from "../components/ServerPage";
import { useCan } from "../store";
import { useTitle } from "../useTitle";

const AskingPane = ({ server }: { server: Server }) => <RequestsPane server={server} links />;

const PlayingPanes = ({ server }: { server: Server }) => {
  const admin = useCan(server.id)("manage");
  return (
    <>
      <OnlinePane server={server} />
      {admin && <OperatorsPane server={server} />}
    </>
  );
};

const ReportedPanes = ({ server }: { server: Server }) => (
  <>
    {server.reports && <ReportsPane server={server} />}
    <BannedPane server={server} />
  </>
);

function Lists({ server }: { server: Server }) {
  const { t } = useTranslation();
  const players = useCan(server.id)("players");
  const lists = players ? [AskingPane, PlayingPanes, WhitelistPane, ReportedPanes] : [AskingPane, PlayingPanes];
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
  const can = useCan(useParams().id);
  const players = can("players");
  useTitle(t("players.title"));
  return (
    <>
      <Loading label={t("servers.loading")} className="board board--even">
        <div className="column">
          <LoadingPlayers className="pane--requests" title={t("players.requests")} />
        </div>
        <div className="column">
          <LoadingPlayers title={t("players.online")} />
          {can("manage") && <LoadingPlayers className="pane--requests" title={t("operators.title")} />}
        </div>
        {players && (
          <>
            <div className="column">
              <LoadingPlayers title={t("players.whitelist")} lines={1} foot />
            </div>
            <div className="column">
              {/* As high as with no open report. */}
              <LoadingPane className="pane--requests" title={t("reports.title")}>
                <p className="pane__empty">
                  <Skeleton shape="text" className="loadingNote" />
                </p>
              </LoadingPane>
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
