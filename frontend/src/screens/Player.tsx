import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router";

import { copy, playerKey } from "../actions";
import { api, type JoinRequest, type PlayerInfo, type PlayerMark, type Report, type Server } from "../api";
import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { alertCircle, arrowLeft, block, check, close, copy as copyIcon, shieldUser, trash, undo, user, userAdd, userRemove } from "../components/beyond/icons/plain";
import BarChart from "../components/beyond/primitives/barChart";
import Button from "../components/beyond/primitives/button";
import EmptyState from "../components/beyond/primitives/emptyState";
import RelativeTime from "../components/beyond/primitives/relativeTime";
import Skeleton from "../components/beyond/primitives/skeleton";
import CopyText from "../components/beyond/text/copyText";
import Failed from "../components/Failed";
import Loading, { LoadingPane } from "../components/Loading";
import Pane from "../components/Pane";
import { calledIn, onlyOnce, useForget, usePlayer, useReport, useRequest, useWaits } from "../components/playerActions";
import PlayDays from "../components/PlayDays";
import PlayerFace from "../components/PlayerFace";
import { ReportedBy } from "../components/ReportWho";
import ServerPage from "../components/ServerPage";
import TimeLeft from "../components/TimeLeft";
import { usePlaytime } from "../components/usePlaytime";
import { samePlayer } from "../playerName";
import { typedBy } from "../reports";
import { useAccount, useCan, useRealServer, useStore, useWaiting } from "../store";
import { useLive, type Again } from "../useLive";
import { useTitle } from "../useTitle";
import type { Change } from "../waiting";
import "./player.css";

const WEEK = 7 * 24 * 60 * 60_000;
/** Always the date, the time is its tooltip. */
const Day = ({ at }: { at: number }) => <RelativeTime date={at} threshold={-1} />;
const lost = () => document.activeElement === document.body;
const FACTS = ["playtime", "visits", "deaths", "mobs", "blocks", "distance"] as const;

/** What this person just did here, until the player is loaded again. is: what the page shows, really: what the backend told. */
function useMine(is: boolean, really: boolean, change: Change | undefined) {
  const by = useAccount()?.name;
  const [mine, setMine] = useState<NonNullable<PlayerInfo["listed"]>>();
  if (!is && mine) setMine(undefined);
  if (is && !really && change && by !== undefined && mine?.at !== change.at) setMine({ at: change.at, by });
  return is ? mine : undefined;
}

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
  const off = useWaits(server.id, request.name);
  return (
    <Pane fill={false} title={t("player.asks")} note={<>{request.discord === null ? t("players.fromLink") : `@${request.discord}`}, <RelativeTime date={request.at} /></>}>
      <div className="playerPart">
        {request.note && <p className="ownText selectable">{request.note}</p>}
        <div className="playerActs" onClickCapture={onlyOnce}>
          <Button size="sm" tone="secondary" icon={<DrawnIcon icon={close} dashed={off} />} disabled={off} focusableWhenDisabled onClick={(event) => answer(request, false)(event.currentTarget)}>
            {t("menu.decline")}
          </Button>
          <Button size="sm" tone="primary" icon={<DrawnIcon icon={check} dashed={off} />} disabled={off} focusableWhenDisabled onClick={(event) => answer(request, true)(event.currentTarget)}>
            {t("menu.accept")}
          </Button>
        </div>
      </div>
    </Pane>
  );
}

function Reports({ server, reports }: { server: Server; reports: Report[] }) {
  const { t } = useTranslation();
  const close = useReport(server.id);
  const off = useWaits(server.id, reports[0].player);
  return (
    <Pane fill={false} title={t("reports.title")} note={t("reports.open", { count: reports.length })}>
      <ul className="playerMarks" onClickCapture={onlyOnce}>
        {reports.map((report) => (
          <li key={report.id}>
            <DrawnIcon icon={alertCircle} />
            <div>
              <p className="playerMarks__said selectable">{report.text}</p>
              <p className="meta">
                <ReportedBy server={server} report={report} on={report.player} threshold={WEEK} />
              </p>
              {report.from === "page" && <p className="meta">{t("reports.typed", { name: report.by })}</p>}
              {report.discord !== null && <p className="meta">{t("reports.picked", { name: report.discord })}</p>}
            </div>
            <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={check} dashed={off} />} disabled={off} focusableWhenDisabled label={t(report.from === "page" ? "reports.closeFromPage" : "reports.closeFrom", { name: report.by })} tooltipSide="left" onClick={(event) => close(report, event.currentTarget)} />
          </li>
        ))}
      </ul>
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
                {action === "ban" && lifted === null && (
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
  const facts: Record<(typeof FACTS)[number], string | null> = {
    playtime: playtime === null ? null : time(playtime),
    visits: visits === null ? null : number(visits),
    deaths: deaths === null ? null : number(deaths),
    mobs: mobs === null ? null : number(mobs),
    blocks: blocks === null ? null : number(blocks),
    distance: distance === null ? null : distance < 1000 ? number(distance, { style: "unit", unit: "meter" }) : number(distance / 1000, { style: "unit", unit: "kilometer", maximumFractionDigits: 1 }),
  };
  const known = FACTS.filter((key) => facts[key] !== null);
  return (
    <>
      {/* They were there on days that nobody noted. */}
      {visits !== null && (
        <Pane fill={false} title={t("player.days")} note={lately > 0 ? t("player.daysNote", { count: days.length, time: time(lately) }) : undefined}>
          <div className="playerPart">
            <PlayDays days={days} />
          </div>
        </Pane>
      )}
      <Pane fill={false} title={t("player.stats")} note={known.length ? t("player.statsNote") : undefined}>
        {known.length ? (
          <dl className="playerFacts">
            {known.map((key) => (
              <div key={key}>
                <dt>{t(`player.${key}`)}</dt>
                <dd>{facts[key]}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="pane__empty">{t("player.notCounted")}</p>
        )}
      </Pane>
    </>
  );
}

function Forget({ allowed, off, runs, why, forget }: ReturnType<typeof useForget>) {
  const { t } = useTranslation();
  const id = useId();
  if (!allowed) return null;
  return (
    <div className="pane playerForget">
      <p id={id} className="meta">
        {why}
      </p>
      <Button size="sm" tone="secondary" icon={<DrawnIcon icon={trash} dashed={off} />} status={runs ? "loading" : "idle"} disabled={off} focusableWhenDisabled aria-describedby={id} onClick={() => void forget()}>
        {t("forget.open")}
      </Button>
    </div>
  );
}

function Known({ server, player, requests, old, forget, ...retry }: { server: Server; player: PlayerInfo; requests: JoinRequest[]; old?: number; forget: ReturnType<typeof useForget> } & Again) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const { name, discord, played, marks } = player;
  const { allowed, acts, deopAct } = usePlayer(server);
  const [listedAs, bannedAs, operatorAs] = [calledIn(player, "whitelist"), calledIn(player, "banned"), calledIn(player, "operators")];
  const operator = operatorAs === null ? null : deopAct(name, operatorAs);
  const isOperator = operator !== null;
  const buttons = allowed ? [...acts(name, player), ...(operator ? [operator] : [])] : [];
  const whyId = useId();
  const here = server.online.find((p) => samePlayer(p.name, name));
  const isOn = (list: string[], as: string | null) => as !== null && list.some((other) => samePlayer(other, as));
  const ban = bannedAs === null ? undefined : server.banned.find((one) => samePlayer(one.player, bannedAs));
  const banned = ban !== undefined;
  const white = isOn(server.whitelist, listedAs);
  const real = useRealServer(server.id) ?? server;
  const change = useWaiting(server.id, playerKey(name));
  const listed = useMine(white, isOn(real.whitelist, listedAs), change) ?? player.listed;
  const lifted = useMine(!banned, !isOn(real.banned.map((one) => one.player), bannedAs), change);
  const heading = useRef<HTMLHeadingElement>(null);
  useTitle(name, server.name);
  const fresh = old === undefined;
  const reports = (server.reports ?? []).filter((r) => samePlayer(r.player, name));
  const asking = [...requests, ...reports].map((r) => r.id).join(" ");
  // The link that led here is gone, or what had the focus: the request, the button to try again or to take operator away.
  useLayoutEffect(() => {
    if (lost()) heading.current?.focus({ preventScroll: true });
  }, [asking, fresh, isOperator]);

  return (
    <div className="playerPage">
      <div className="column">
        <section className="pane playerHead" aria-labelledby={id}>
          <BackButton server={server} />
          {!fresh && <Failed {...retry}>{t("player.old", { time: new Date(old).toLocaleTimeString(i18n.resolvedLanguage, { timeStyle: "short" }) })}</Failed>}
          <div className="playerHead__who">
            <PlayerFace name={name} src={api.face(name)} size="xl" />
            <div>
              <div className="playerHead__name">
                <h1 id={id} ref={heading} tabIndex={-1} className="selectable">
                  {name}
                </h1>
                <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={copyIcon} />} label={t("menu.copyName")} onClick={() => copy(name)} />
              </div>
              {banned && (
                <p className="bad">
                  {t("player.banned")}
                  {ban.discord && `, ${t(`bans.discord.${ban.discord}`)}`}
                </p>
              )}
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
            <div className="playerActs" onClickCapture={onlyOnce}>
              {buttons.map(({ label, icon, off, why, runs, danger, run }, i) => (
                <Button key={i} size="sm" tone={danger ? "danger" : "secondary"} icon={<DrawnIcon icon={icon} dashed={off} />} status={runs ? "loading" : "idle"} disabled={off} focusableWhenDisabled aria-describedby={why ? whyId + i : undefined} onClick={(event) => run(event.currentTarget)}>
                  {label}
                </Button>
              ))}
            </div>
          )}
          {buttons.map(({ why }, i) => why && <p key={i} id={whyId + i} className="meta">{why}</p>)}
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
              <dd>{played ? <Day at={played.firstSeen} /> : t("player.unknown")}</dd>
            </div>
            {isOperator && (
              <div>
                <dt>{t("operators.is")}</dt>
                <dd>{t("operators.yes")}</dd>
              </div>
            )}
            {allowed && (
              <div>
                <dt>{t(white ? "player.listed" : "players.whitelist")}</dt>
                <dd>
                  {white && listed ? (
                    <>
                      <Day at={listed.at} />, {t(listed.link ? "player.byLink" : "player.by", { name: listed.by })}
                    </>
                  ) : (
                    t(white ? "player.unknown" : "player.notListed")
                  )}
                </dd>
              </div>
            )}
          </dl>
        </section>
        {requests.map((request) => (
          <Asked key={request.id} server={server} request={request} />
        ))}
        {reports.length > 0 && <Reports server={server} reports={reports} />}
        {marks && <Marks marks={lifted ? marks.map((mark) => (mark.action === "ban" && mark.lifted === null ? { ...mark, lifted } : mark)) : marks} />}
      </div>
      <div className="column">
        <Stats name={name} played={played} />
        <Forget {...forget} />
      </div>
    </div>
  );
}

function Unreachable({ server, name, ...retry }: { server: Server; name: string } & Again) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useTitle(name, server.name);
  useEffect(() => {
    if (lost()) heading.current?.focus();
  }, []);
  return (
    <div className="playerHead">
      <BackButton server={server} />
      <h1 ref={heading} tabIndex={-1}>{name}</h1>
      <Failed {...retry}>{t("player.unreachable")}</Failed>
    </div>
  );
}

/** The page's own shapes. With the server its buttons are the ones that come. */
function LoadingPlayer({ server }: { server?: Server }) {
  const { t } = useTranslation();
  const { id = "", name = "" } = useParams();
  const allowed = useCan(id)("players");
  const is = (other: string) => samePlayer(other, name);
  const white = server?.whitelist.some(is);
  const banned = server?.banned.some((ban) => is(ban.player));
  const operator = server?.operators.some(is);
  useTitle(name, server?.name);
  const acts = server && [
    { label: t(white ? "menu.disallow" : "menu.allow"), icon: white ? close : userAdd },
    { label: t("players.kick"), icon: userRemove },
    { label: t(banned ? "players.unban" : "players.ban"), icon: banned ? undo : block },
    ...(operator ? [{ label: t("operators.take"), icon: shieldUser }] : []),
  ];
  const facts = (names: string[]) => (
    <dl className="playerFacts">
      {names.map((fact) => (
        <div key={fact}>
          <dt>{fact}</dt>
          {/* The Discord name is a button to copy it. */}
          <dd className={fact === t("player.discord") ? "loadingCopy" : undefined}>
            <Skeleton shape="text" className="loadingNote" />
          </dd>
        </div>
      ))}
    </dl>
  );

  return (
    <Loading label={t("player.loading")} className="playerPage">
      <div className="column">
        <section className="pane playerHead">
          <Button size="sm" tone="ghost" icon={<DrawnIcon icon={arrowLeft} />}>
            {t("player.back")}
          </Button>
          <div className="playerHead__who">
            <PlayerFace name={name} size="xl" />
            <div>
              <div className="playerHead__name">
                <h1>{name}</h1>
                <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={copyIcon} />} label={t("menu.copyName")} />
              </div>
              <p>
                <Skeleton shape="text" />
              </p>
            </div>
          </div>
          {allowed && (
            <div className="playerActs">
              {acts
                ? acts.map(({ label, icon }) => (
                    <Button key={label} size="sm" tone="secondary" icon={<DrawnIcon icon={icon} dashed />} disabled>
                      {label}
                    </Button>
                  ))
                : [1, 2, 3].map((one) => <Skeleton key={one} className="loadingButton" />)}
            </div>
          )}
          {facts([allowed && t("player.discord"), t("player.firstSeen"), operator && t("operators.is"), allowed && t(white ? "player.listed" : "players.whitelist")].filter((fact) => typeof fact === "string"))}
        </section>
        {allowed && (
          <LoadingPane title={t("player.marks")} fill={false}>
            {null}
          </LoadingPane>
        )}
      </div>
      <div className="column">
        <LoadingPane title={t("player.days")} fill={false}>
          <div className="playerPart">
            <div className="playDays">
              <p className="meta">
                <Skeleton shape="text" className="loadingNote" />
              </p>
              <BarChart label={t("player.days")} loading loadingCount={14} data={[]} showLabels={false} />
              <div className="playDays__days meta">
                {Array.from({ length: 14 }, (_, i) => (
                  <Skeleton key={i} shape="text" lines={2} />
                ))}
              </div>
              <p className="meta loadingSummary">
                <Skeleton shape="text" />
              </p>
            </div>
          </div>
        </LoadingPane>
        <LoadingPane title={t("player.stats")} fill={false}>
          {facts(FACTS.map((fact) => t(`player.${fact}`)))}
        </LoadingPane>
      </div>
    </Loading>
  );
}

function View({ server, name }: { server: Server; name: string }) {
  const { id } = server;
  const [shown, setShown] = useState<PlayerInfo>();
  // The address can have a name from before.
  const is = (other: string) => samePlayer(other, name) || (shown !== undefined && samePlayer(other, shown.name));
  // Someone from Discord and someone with a link can ask under the same name.
  const asks = server.requests.filter((r) => is(r.name));
  // What a live event can change here. Only what is true: a change that waits is not in the answer yet.
  const { state, online, whitelist, banned, operators, requests, reports, discordNames } = useRealServer(id) ?? server;
  const bannedAs = shown && calledIn(shown, "banned");
  const ban = banned.find((b) => (bannedAs ? samePlayer(b.player, bannedAs) : is(b.player)));
  // Someone with a new name can come onto a list under that one.
  const changed = [state, whitelist.length, banned.length, operators.length, ...online.filter((p) => is(p.name)).map((p) => p.joinedAt), whitelist.some(is), operators.some(is), ban && String(ban.until), ...requests.filter((r) => is(r.name)).map((r) => r.id), ...(reports ?? []).filter((r) => is(r.player) || typedBy(r, name)).map((r) => r.id), discordNames.some((known) => is(known.player)), useCan(id)("players"), useStore((s) => s.activityChanged)].join(" ");
  const { data: player, failed, at, again, trying } = useLive(useCallback(() => api.player(id, name), [id, name]), changed);
  if (player && player !== shown) setShown(player);

  const navigate = useNavigate();
  // Someone who went elsewhere meanwhile stays there.
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  // In place of this page, so that back does not lead to nobody.
  const forget = useForget(id, shown?.name ?? name, Boolean(player?.onlyBan), () => {
    const [path, options] = listOf(server);
    if (here.current) void navigate(path, { ...options, replace: true });
  });
  // The live data can be faster than the answer.
  const known = player === null && forget.runs ? shown : player;

  if (known === null) return <Nobody server={server} gone={shown?.name} />;
  if (known) return <Known server={server} player={known} forget={forget} requests={asks} old={failed ? at : undefined} again={again} trying={trying} />;
  if (failed) return <Unreachable server={server} name={name} again={again} trying={trying} />;
  return <LoadingPlayer server={server} />;
}

export default function Player() {
  const { name = "" } = useParams();
  return <ServerPage loading={<LoadingPlayer />}>{(server) => <View key={`${server.id} ${name.toLowerCase()}`} server={server} name={name} />}</ServerPage>;
}
