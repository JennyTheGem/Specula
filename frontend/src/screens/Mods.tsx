import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router";

import { isStopped, powerKey, stop } from "../actions";
import type { Server } from "../api";
import AddModsPane from "../components/AddModsPane";
import Alert from "../components/beyond/primitives/alert";
import Button from "../components/beyond/primitives/button";
import Loading, { LoadingPane } from "../components/Loading";
import ModsPane, { LOCK } from "../components/ModsPane";
import ServerPage from "../components/ServerPage";
import { modKind, modsLock } from "../mods";
import { useRunning } from "../store";
import { useTitle } from "../useTitle";
import "../components/mods.css";

/** Why nothing can be changed here now. A running server can be stopped from it. */
function LockLine({ server, lock }: { server: Server; lock: string | null }) {
  const { t } = useTranslation();
  const power = useRunning()(powerKey(server));
  const stopping = power?.act === "stop" || server.state === "stopping";
  // It keeps its words while it closes.
  const now = { text: lock, stops: !isStopped(server) };
  const [said, setSaid] = useState(now);
  if (lock && (lock !== said.text || now.stops !== said.stops)) setSaid(now);
  return (
    <Alert
      id={LOCK}
      className="modsLock"
      open={lock !== null}
      action={
        said.stops && (
          <Button size="sm" tone="secondary" status={stopping ? "loading" : "idle"} disabled={!stopping && (server.state !== "online" || server.backingUp || power?.late)} focusableWhenDisabled onClick={() => stop(server)}>
            {t("power.stop")}
          </Button>
        )
      }
    >
      {said.text}
    </Alert>
  );
}

function View({ server }: { server: Server }) {
  const kind = modKind(server);
  const lock = modsLock(server);
  const page = useRef<HTMLDivElement>(null);
  useTitle(kind, server.name);

  // It starts while one of its switches has the focus: that goes to the title of the pane.
  useLayoutEffect(() => {
    const { activeElement } = document;
    if (lock && page.current?.contains(activeElement) && activeElement!.matches(":disabled")) activeElement!.closest(".pane")?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
  }, [lock]);

  return (
    <>
      <h1 className="sr-only" tabIndex={-1}>{kind}</h1>
      <LockLine server={server} lock={lock} />
      <div ref={page} className="board board--even">
        <div className="column column--addMods">
          <AddModsPane server={server} locked={lock !== null} />
        </div>
        <div className="column">
          <ModsPane server={server} mods={server.mods!} locked={lock !== null} />
        </div>
      </div>
    </>
  );
}

function LoadingMods() {
  const { t } = useTranslation();
  useTitle(t("mods.kind.mods"));
  return (
    <Loading label={t("servers.loading")} className="board board--even">
      <div className="column">
        <LoadingPane title={t("mods.add.mods")} />
      </div>
      <div className="column">
        <LoadingPane title={t("mods.kind.mods")} />
      </div>
    </Loading>
  );
}

export default function Mods() {
  // A server without mods has no such page, also when its type changes meanwhile.
  return <ServerPage loading={<LoadingMods />}>{(server) => (server.mods ? <View key={server.id} server={server} /> : <Navigate to={`/servers/${server.id}`} replace />)}</ServerPage>;
}
