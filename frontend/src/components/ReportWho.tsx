import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { api, type Report, type Server } from "../api";
import { playerPath, samePlayer } from "../playerName";
import { writersOf } from "../reports";
import RelativeTime from "./beyond/primitives/relativeTime";
import PlayerFace from "./PlayerFace";

type TagProps = { serverId: string; name: string; discord?: string; face?: boolean };

/** A player's name in a line of text, a link to their page. */
function PlayerTag({ serverId, name, discord, face }: TagProps) {
  return (
    <Link className="playerTag" to={playerPath(serverId, name)} state={{ toTitle: true }} draggable={false}>
      {face && <PlayerFace name={name} src={api.face(name)} />}
      <span>
        <b>{name}</b>
        {discord && ` @${discord}`}
      </span>
    </Link>
  );
}

/** Who wrote a report and when, in one line. on: the player whose page this is. */
export function ReportedBy({ server, report, on, threshold }: { server: Server; report: Report; on?: string; threshold?: number }) {
  const { t } = useTranslation();
  const { from, by, at } = report;
  const [writer, ...others] = writersOf(report, server.discordNames);
  const one = writer !== undefined && others.length === 0;
  return (
    <span className="reportedBy">
      {from === "page" ? (
        t("reports.fromPage", { name: by })
      ) : (
        <>
          {t("reports.by")} {!one ? `@${by}` : on !== undefined && samePlayer(writer, on) ? `${writer} @${by}` : <PlayerTag serverId={server.id} name={writer} discord={by} />}
        </>
      )}
      , <RelativeTime date={at} threshold={threshold} />
    </span>
  );
}

/** Both people of a report. Several players of one Discord person are all there. */
export function ReportWho({ server, report }: { server: Server; report: Report }) {
  const { t } = useTranslation();
  const { id, discordNames } = server;
  const { from, by, player } = report;
  const writers = writersOf(report, discordNames);
  return (
    <dl className="reportWho">
      <dt>{t("reports.who")}</dt>
      <dd>
        <PlayerTag serverId={id} name={player} face />
      </dd>
      <dt>{t("reports.by")}</dt>
      <dd>
        {from === "page" ? t("reports.unverified", { name: by }) : writers.length !== 1 && (writers.length ? t("reports.playsAs", { name: by }) : `@${by}`)}
        {writers.map((name) => (
          <PlayerTag key={name} serverId={id} name={name} discord={writers.length === 1 ? by : undefined} face />
        ))}
      </dd>
    </dl>
  );
}
