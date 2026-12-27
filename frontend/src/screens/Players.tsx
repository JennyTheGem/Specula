import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import { BannedPane, OnlinePane, RequestsPane, WhitelistPane } from "../components/PlayerPanes";
import ServerPage from "../components/ServerPage";
import { useCan } from "../store";
import { useTitle } from "../useTitle";

function Lists({ server }: { server: Server }) {
  const { t } = useTranslation();
  const lists = useCan(server.id)("players") ? [RequestsPane, OnlinePane, WhitelistPane, BannedPane] : [RequestsPane, OnlinePane];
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
    </>
  );
}

export default function Players() {
  return <ServerPage>{(server) => <Lists key={server.id} server={server} />}</ServerPage>;
}
