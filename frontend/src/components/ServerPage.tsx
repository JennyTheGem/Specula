import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";
import { useShallow } from "zustand/react/shallow";

import type { Server } from "../api";
import { reconnect, useServer, useStore } from "../store";
import { useTitle } from "../useTitle";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { server as serverIcon } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import EmptyState from "./beyond/primitives/emptyState";
import Failed from "./Failed";
import Loading, { LoadingRows } from "./Loading";

function Missing() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  useTitle(t("servers.notFound"));
  return (
    <EmptyState
      titleAs="h1"
      icon={<DrawnIcon icon={serverIcon} dashed />}
      title={t("servers.notFound")}
      description={t("servers.notFoundHint")}
      action={
        <Button tone="secondary" onClick={() => void navigate("/servers")}>
          {t("servers.back")}
        </Button>
      }
    />
  );
}

type Props = {
  children: (server: Server) => ReactNode;
  /** What stands there until the servers have arrived: the page's own shapes, inside a Loading. */
  loading?: ReactNode;
};

/** Finds the server of the address, or says that it is not there. */
export default function ServerPage({ children, loading }: Props) {
  const { t } = useTranslation();
  const server = useServer(useParams().id);
  const { loaded, lost, connecting } = useStore(useShallow((s) => ({ loaded: s.loaded, lost: s.lost, connecting: s.connecting })));
  const there = Boolean(server);
  const wasThere = useRef(false);

  // Removed while it was open: focus went with the board.
  useEffect(() => {
    if (wasThere.current && !there && document.activeElement === document.body) document.querySelector<HTMLElement>("main")?.focus();
    wasThere.current = there;
  }, [there]);

  if (server) return children(server);
  if (loaded) return <Missing />;
  if (lost) return <Failed className="loadingPage" again={reconnect} trying={connecting} />;
  return (
    loading ?? (
      <Loading label={t("servers.loading")} className="loadingPage">
        <LoadingRows />
      </Loading>
    )
  );
}
