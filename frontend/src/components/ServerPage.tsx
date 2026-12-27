import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router";

import type { Server } from "../api";
import { useServer, useStore } from "../store";
import { useTitle } from "../useTitle";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { server as serverIcon } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import EmptyState from "./beyond/primitives/emptyState";
import Skeleton from "./beyond/primitives/skeleton";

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

/** Finds the server of the address, or says that it is not there. */
export default function ServerPage({ children }: { children: (server: Server) => ReactNode }) {
  const { t } = useTranslation();
  const server = useServer(useParams().id);
  const loaded = useStore((s) => s.loaded);
  const there = Boolean(server);
  const wasThere = useRef(false);

  // Removed while it was open: focus went with the board.
  useEffect(() => {
    if (wasThere.current && !there && document.activeElement === document.body) document.querySelector<HTMLElement>("main")?.focus();
    wasThere.current = there;
  }, [there]);

  if (server) return children(server);
  if (!loaded) return <Skeleton className="loadingPage" role="status" aria-hidden={false} aria-label={t("servers.loading")} />;
  return <Missing />;
}
