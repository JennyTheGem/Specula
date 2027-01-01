import { useMemo, useState } from "react";

import type { MapPage, Server, StatusPage } from "../../api";
import type { Language } from "../../api/pageTexts";
import { okDiscord, publicStatus } from "../../api/statusPage";
import { uptimeDays } from "../../uptime";
import PublicPage from "../PublicPage";
import StatusView from "../StatusView";
import PagePreview from "./PagePreview";

const HOUR = 60 * 60_000;
const PLAYERS = ["Waldkauz", "Haselmaus", "Kupferkessel", "Nachtfalter"];

type Props = { page: StatusPage; map: MapPage; server: Server; whitelist: boolean; reportPage: boolean; language: Language };

/** The real page of a server that runs, with sample players and a sample chart. */
export default function StatusPreview({ page, map, server, whitelist, reportPage, language }: Props) {
  const [now] = useState(() => Date.now());
  const days = useMemo(() => {
    const stop = (ago: number, hours: number) => ({ from: now - ago * 24 * HOUR, to: now - (ago * 24 - hours) * HOUR });
    return uptimeDays({ since: 0, off: [stop(71, 5), stop(33, 14), stop(8, 2)], maintenance: [], unknown: [] }, now, "UTC");
  }, [now]);
  const running: Server = { ...server, state: "online", since: now - 30 * HOUR, maintenance: null, online: PLAYERS.map((name) => ({ name, joinedAt: now })), onlineKnown: true };
  // Half a link is not one yet.
  const discord = okDiscord(page.discord) ? page.discord : "";
  return (
    <PagePreview language={language}>
      <PublicPage full look={page.look} preview>
        <StatusView preview id={server.id} status={publicStatus(running, { ...page, discord }, map, whitelist, reportPage, () => days)} />
      </PublicPage>
    </PagePreview>
  );
}
