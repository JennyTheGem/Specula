import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router";

import { copy } from "../actions";
import { api, type JoinRequest, type PlayerInfo, type PlayerMark, type Server } from "../api";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { arrowLeft, block, check, close, copy as copyIcon, user, userRemove } from "../components/beyond/icons/plain";
import Alert from "../components/beyond/primitives/alert";
import Button from "../components/beyond/primitives/button";
import EmptyState from "../components/beyond/primitives/emptyState";
import RelativeTime from "../components/beyond/primitives/relativeTime";
import Skeleton from "../components/beyond/primitives/skeleton";
import CopyText from "../components/beyond/text/copyText";
import Pane from "../components/Pane";
import { usePlayer, useRequest } from "../components/playerActions";
import PlayDays from "../components/PlayDays";
import PlayerFace from "../components/PlayerFace";
import ServerPage from "../components/ServerPage";
import TimeLeft from "../components/TimeLeft";
import { usePlaytime } from "../components/usePlaytime";
import { samePlayer } from "../playerName";
import { useCan } from "../store";
import { useLive } from "../useLive";
import { useTitle } from "../useTitle";
import "./player.css";

const WEEK = 7 * 24 * 60 * 60_000;
/** Always the date, the time is its tooltip. */
const Day = ({ at }: { at: number }) => <RelativeTime date={at} threshold={-1} />;
const lost = () => document.activeElement === document.body;

const listOf = (server: Server) => [`/servers/${server.id}/players`, { state: { toTitle: true } }] as const;

/** To where the person came from. A page opened by its address has nothing before it, so that one goes to the players. */
function BackButton({ server }: { server: Server }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // Every link to a player in the app sets it, and it survives a reload.
  const fromApp = Boolean(useLocation().state?.toTitle);
  return (
    <Button size="sm" tone="ghost" icon={<DrawnIcon icon={arrowLeft} />} onClick={() => void (fromApp ? navigate(-1) : navigate(...listOf(server)))}>
      {t("player.back")}
    </Button>
  );
}

/** gone: who was shown here a moment ago. */
function Nobody({ server, gone }: { server: Server; gone?: string }) {
  const { t } = useTranslation();
  // Helpers only get who is online or asks to join.
  const all = useCan(server.id)("players");
  const title = gone ? t("player.gone", { name: gone }) : t(all ? "player.missing" : "player.notHere");
  useTitle(title, server.name);
  useEffect(() => {
    if (lost()) document.querySelector<HTMLElement>("main")?.focus();
  }, []);
  return <EmptyState titleAs="h1" icon={<DrawnIcon icon={user} dashed />} title={title} description={t(!all ? "player.helperHint" : gone ? "player.goneHint" : "player.missingHint")} action={<Button asChild tone="secondary"><Link to={listOf(server)[0]} {...listOf(server)[1]}>{t("player.all")}</Link></Button>} />;
}

function Asked({ server, request }: { server: Server; request: JoinRequest }) {
  const { t } = useTranslation();
  const { answer } = useRequest(server.id);
  return (
    <Pane fill={false} title={t("player.asks")} note={<>@{request.discord}, <RelativeTime date={request.at} /></>}>
      <div className="playerPart">
        {request.note && <p className="ownText selectable">{request.note}</p>}
        <div className="playerActs">
          <Button size="sm" tone="secondary" icon={<DrawnIcon icon={close} />} onClick={(event) => answer(request, false)(event.currentTarget)}>
            {t("menu.decline")}
          </Button>
          <Button size="sm" tone="primary" icon={<DrawnIcon icon={check} />} onClick={(event) => answer(request, true)(event.currentTarget)}>
            {t("menu.accept")}
          </Button>
        </div>
      </div>
    </Pane>
  );
}

function Marks({ marks }: { marks: PlayerMark[] }) {
  const { t } = useTranslation();
  return (
    <Pane fill={false} title={t("player.marks")} note={marks.length ? undefined : t("player.noMarks")}>
      {marks.length > 0 && (
        <ul className="playerMarks">
          {marks.map(({ action, at, by, reason, until, lifted }) => (
            <li key={`${action} ${at}`}>
              <DrawnIcon icon={action === "ban" ? block : userRemove} />
              <div>
                <h3>{t(action === "ban" ? "player.wasBanned" : "player.wasKicked")}</h3>
                <p className={reason ? "selectable" : undefined}>{reason || t("player.noReason")}</p>
                <p className="meta">
                  <RelativeTime date={at} threshold={WEEK} />, {t("player.by", { name: by })}
                </p>
                {action === "ban" && !lifted && (
                  <p className="meta">
                    <TimeLeft until={until ?? null} />
                  </p>
                )}
                {lifted && (
                  <p className="meta">
                    {t(lifted.by === null ? "bans.ranOut" : "player.lifted")} <RelativeTime date={lifted.at} threshold={WEEK} />
                    {lifted.by !== null && `, ${t("player.by", { name: lifted.by })}`}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Pane>
  );
}

function Stats({ name, played }: Pick<PlayerInfo, "name" | "played">) {
  const { t, i18n } = useTranslation();
  const time = usePlaytime();
  if (!played)
    return (
      <Pane fill={false} title={t("player.stats")}>
        <p className="pane__empty">{t("player.noStats", { name })}</p>
      </Pane>
    );

  const number = (value: number, options?: Intl.NumberFormatOptions) => value.toLocaleString(i18n.resolvedLanguage, options);
  const { playtime, visits, deaths, mobs, blocks, distance, days } = played;
  const lately = days.reduce((sum, day) => sum + day.playtime, 0);
  const facts = {
    playtime: time(playtime),
    visits: number(visits),
    deaths: number(deaths),
    mobs: number(mobs),
    blocks: number(blocks),
    distance: distance < 1000 ? number(distance, { style: "unit", unit: "meter" }) : number(distance / 1000, { style: "unit", unit: "kilometer", maximumFractionDigits: 1 }),
  };
  return (
    <>
      <Pane fill={false} title={t("player.days")} note={lately > 0 ? t("player.daysNote", { count: days.length, time: time(lately) }) : undefined}>
        <div className="playerPart">
          <PlayDays days={days} />
        </div>
      </Pane>
      <Pane fill={false} title={t("player.stats")} note={t("player.statsNote")}>
        <dl className="playerFacts">
          {(Object.keys(facts) as (keyof typeof facts)[]).map((key) => (
            <div key={key}>
              <dt>{t(`player.${key}`)}</dt>
              <dd>{facts[key]}</dd>
            </div>
          ))}
        </dl>
      </Pane>
    </>
  );
}

function Known({ server, player, request, old }: { server: Server; player: PlayerInfo; request?: JoinRequest; old?: number }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const { name, discord, played, listed, marks } = player;
  const { allowed, acts } = usePlayer(server);
  const here = server.online.find((p) => samePlayer(p.name, name));
  const banned = server.banned.some((ban) => samePlayer(ban.player, name));
  const white = server.whitelist.some((other) => samePlayer(other, name));
  const heading = useRef<HTMLHeadingElement>(null);
  useTitle(name, server.name);
  // The link that led here is gone, or the request that had the focus.
  useEffect(() => {
    if (lost()) heading.current?.focus({ preventScroll: true });
  }, [request?.id]);

  return (
    <div className="playerPage">
      <div className="column">
        <section className="pane playerHead" aria-labelledby={id}>
          <BackButton server={server} />
          {old !== undefined && <Alert tone="danger">{t("player.old", { time: new Date(old).toLocaleTimeString(i18n.resolvedLanguage, { timeStyle: "short" }) })}</Alert>}
          <div className="playerHead__who">
            <PlayerFace name={name} src={api.face(name)} size="xl" />
            <div>
              <div className="playerHead__name">
                <h1 id={id} ref={heading} tabIndex={-1} className="selectable">
                  {name}
                </h1>
                <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={copyIcon} />} label={t("menu.copyName")} onClick={() => copy(name)} />
              </div>
              {banned && <p className="bad">{t("player.banned")}</p>}
              <p>
                {here ? (
                  <>
                    {t("player.online")} <RelativeTime date={here.joinedAt} />
                  </>
                ) : played ? (
                  <>
                    {t("player.lastSeen")} <RelativeTime date={played.lastSeen} threshold={WEEK} />
                  </>
                ) : (
                  t("player.never")
                )}
              </p>
            </div>
          </div>
          {allowed && (
            <div className="playerActs">
              {acts(name).map(({ label, icon, off, danger, run }, i) => (
                <Button key={i} size="sm" tone={danger ? "danger" : "secondary"} icon={<DrawnIcon icon={icon} dashed={off} />} disabled={off} focusableWhenDisabled onClick={(event) => run(event.currentTarget)}>
                  {label}
                </Button>
              ))}
            </div>
          )}
          <dl className="playerFacts">
            {discord !== undefined && (
              <div>
                <dt>{t("player.discord")}</dt>
                <dd>
                  {discord === null ? (
                    t("player.unknown")
                  ) : (
                    <CopyText value={discord} mono={false} copyLabel={t("menu.copyDiscord")} successLabel={t("menu.copied")} errorLabel={t("menu.copyFailed")}>
                      @{discord}
                    </CopyText>
                  )}
                </dd>
              </div>
            )}
            <div>
              <dt>{t("player.firstSeen")}</dt>
              <dd>{played ? <Day at={played.firstSeen} /> : t("player.notYet")}</dd>
            </div>
            {allowed && (
              <div>
                <dt>{t(white ? "player.listed" : "players.whitelist")}</dt>
                <dd>
                  {white && listed ? (
                    <>
                      <Day at={listed.at} />, {t("player.by", { name: listed.by })}
                    </>
                  ) : (
                    t(white ? "player.unknown" : "player.notListed")
                  )}
                </dd>
              </div>
            )}
          </dl>
        </section>
        {request && <Asked server={server} request={request} />}
        {marks && <Marks marks={marks} />}
      </div>
      <div className="column">
        <Stats name={name} played={played} />
      </div>
    </div>
  );
}

function Unreachable({ server, name }: { server: Server; name: string }) {
  const { t } = useTranslation();
  useTitle(name, server.name);
  return (
    <div className="playerHead">
      <BackButton server={server} />
      <h1>{name}</h1>
      <Alert tone="danger">{t("player.unreachable")}</Alert>
    </div>
  );
}

function View({ server, name }: { server: Server; name: string }) {
  const { t } = useTranslation();
  const { id, state, online, whitelist, banned, requests } = server;
  const is = (other: string) => samePlayer(other, name);
  const request = requests.find((r) => is(r.name));
  // What a live event can change here.
  const ban = banned.find((b) => is(b.player));
  const changed = [state, online.find((p) => is(p.name))?.joinedAt, whitelist.some(is), ban && String(ban.until), request?.id, useCan(id)("players")].join(" ");
  const { data: player, failed, at } = useLive(useCallback(() => api.player(id, name), [id, name]), changed);
  const [shown, setShown] = useState<string>();
  if (player && player.name !== shown) setShown(player.name);

  if (player === null) return <Nobody server={server} gone={shown} />;
  if (player) return <Known server={server} player={player} request={request} old={failed ? at : undefined} />;
  if (failed) return <Unreachable server={server} name={name} />;
  return <Skeleton className="loadingPage" role="status" aria-hidden={false} aria-label={t("player.loading")} />;
}

export default function Player() {
  const { name = "" } = useParams();
  return <ServerPage>{(server) => <View key={`${server.id} ${name.toLowerCase()}`} server={server} name={name} />}</ServerPage>;
}
