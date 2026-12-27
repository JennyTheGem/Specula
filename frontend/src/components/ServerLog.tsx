import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { Server } from "../api";
import { useLog } from "../store";
import LogViewer from "./beyond/primitives/logViewer";
import Skeleton from "./beyond/primitives/skeleton";

/** Holds its place until the server is there. */
export function LoadingLog() {
  return (
    <div className="pane__scroll pane__empty">
      {Array.from({ length: 8 }, (_, i) => (
        <Skeleton key={i} shape="text" />
      ))}
    </div>
  );
}

/** compact leaves out the search, the filters and the thread names. */
export default function ServerLog({ server, compact = false }: { server: Server; compact?: boolean }) {
  const { t } = useTranslation();
  const log = useLog(server.id);
  const lines = useMemo(() => (compact ? log.map(({ level, message, time }) => ({ level, message, time })) : log), [log, compact]);
  return (
    <LogViewer
      // Another server's log starts at its own end.
      key={server.id}
      lines={lines}
      toolbar={!compact}
      label={t("console.log", { name: server.name })}
      levelLabels={{ debug: t("console.debug"), info: t("console.info"), warn: t("console.warn"), error: t("console.error") }}
      filterLabel={t("console.filter")}
      searchLabel={t("console.search")}
      matchLabel={(at, total) => t("console.match", { at, total })}
      countLabel={(total) => t("console.count", { total })}
      noMatchLabel={t("console.noMatch")}
      previousLabel={t("console.previous")}
      nextLabel={t("console.next")}
      newestLabel={t("console.newest")}
      newLabel={(total) => t("console.new", { total })}
      emptyLabel={t("console.empty")}
      hiddenLabel={(total) => t("console.hidden", { total })}
    />
  );
}
