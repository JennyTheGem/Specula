import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import { BannedPane, OnlinePane, RequestsPane, WhitelistPane } from "../components/PlayerPanes";
import ServerPage from "../components/ServerPage";
import { useTitle } from "../useTitle";

function Lists({ server }: { server: Server }) {
  const { t } = useTranslation();
  useTitle(t("players.title"), server.name);
  return (
    <>
      <h1 className="sr-only">{t("players.title")}</h1>
      <div className="board board--even">
        {[RequestsPane, OnlinePane, WhitelistPane, BannedPane].map((List, i) => (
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
