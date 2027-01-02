import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Outlet, useLocation, useNavigate, useNavigationType, useParams } from "react-router";

import { attempt } from "../actions";
import { managesAny } from "../access";
import { accountPageAt } from "../accountPages";
import { isSample } from "../api";
import DrawnIcon, { type DrawnIconProps } from "../components/beyond/icons/DrawnIcon";
import { chevronDown, chevronUp, grid, logout, mapPin, puzzle, robot, server as serverIcon, settings, sliders, terminal, user, users } from "../components/beyond/icons/plain";
import { useMedia } from "../components/beyond/media/useBreakpoint";
import AppShell from "../components/beyond/primitives/appShell";
import Badge from "../components/beyond/primitives/badge";
import Select from "../components/beyond/primitives/select";
import Sidebar from "../components/beyond/primitives/sidebar";
import Failed from "../components/Failed";
import LanguagePicker from "../components/LanguagePicker";
import BanDialog from "../components/BanDialog";
import PasswordDialog from "../components/PasswordDialog";
import { useBot } from "../components/discord/useDiscord";
import RestoreEnd from "../components/RestoreEnd";
import ServerMenu from "../components/ServerMenu";
import ServerTile from "../components/ServerTile";
import WhenDialog from "../components/WhenDialog";
import { DevNavItem } from "../dev/DevParts";
import { modKind } from "../mods";
import { waitingIn } from "../reports";
import { reconnect, signOut, useAccount, useCan, useServer, useStore } from "../store";
import { useHandOn } from "../useHandOn";

const NAV_SERVERS = 5;
/** From this window width in px on the nav starts open. */
const NAV_OPEN = 1024;
/** From this page width in rem on the dashboard fits the window. */
const ROOMY = 71.5;

const nextEntry = (link: HTMLElement) => link.closest("li")?.nextElementSibling?.querySelector("a");

/** One that can leave the nav while it has the focus. */
function PassingEntry({ to, current, icon, children }: { to: string; current: boolean; icon: DrawnIconProps["icon"]; children: string }) {
  const link = useRef<HTMLAnchorElement>(null);
  useHandOn(link, nextEntry);
  return (
    <Sidebar.Item value={to} icon={<DrawnIcon icon={icon} filled={current} />} asChild>
      <Link ref={link} to={to}>
        {children}
      </Link>
    </Sidebar.Item>
  );
}

export default function Shell() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { pathname, state, key } = useLocation();
  // On a phone the nav closes with every page change, also one from a server's menu.
  const [navOpenAt, setNavOpenAt] = useState<string | null>(null);
  // Else going back to that page opens it again.
  if (navOpenAt !== null && navOpenAt !== key) setNavOpenAt(null);
  const toTitle = Boolean(state?.toTitle);
  // A phone held sideways has no height for the rail.
  const flat = useMedia("(max-height: 31rem)");
  const navigate = useNavigate();
  const navigation = useNavigationType();
  const servers = useStore((s) => s.servers);
  const server = useServer(id);
  // Before the first data the pages say it themselves.
  const lost = useStore((s) => s.lost && s.loaded);
  const connecting = useStore((s) => s.connecting);
  const account = useAccount();
  const manage = useCan(server?.id)("manage");
  const base = `/servers/${server?.id}`;
  const discord = useBot(account !== null && managesAny(account));
  // Without a bot its page is reached from the settings.
  const inSettings = pathname.startsWith(`${base}/settings`) || (!discord.hasBot && pathname === `${base}/discord`);
  const waits = waitingIn(server ?? { requests: [], reports: null });
  const inPlayers = pathname.startsWith(`${base}/players`);
  const inAccount = Boolean(accountPageAt(pathname));
  const [unfolded, setUnfolded] = useState(false);
  // Folded, the open server stays in sight.
  const folds = servers.length > NAV_SERVERS;
  const head = servers.slice(0, NAV_SERVERS);
  const listed = !folds || unfolded ? servers : server && !head.includes(server) ? [...head.slice(0, -1), server] : head;

  // The nav takes its share, so the window's width does not say how much is left.
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const main = frame.current?.querySelector("main");
    if (!main) return;
    const measure = () => frame.current?.toggleAttribute("data-roomy", main.offsetWidth >= ROOMY * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(main);
    return () => watch.disconnect();
  }, []);

  const openId = useRef(id);
  useEffect(() => {
    openId.current = id;
  }, [id]);
  const onRemoved = (gone: string) => {
    if (openId.current === gone) void navigate("/servers", { state: { toTitle: true } });
  };

  // A new page starts at its top. Back and forward keep the browser's place.
  const shown = useRef(pathname);
  useEffect(() => {
    const first = shown.current === pathname;
    shown.current = pathname;
    const lost = document.activeElement === document.body;
    if (navigation === "POP") {
      if (first) return;
      const toMain = () => document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
      if (lost) return toMain();
      // An open question closes with its page, and what opened it is gone.
      if (!document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')) return;
      const frame = requestAnimationFrame(toMain);
      return () => cancelAnimationFrame(frame);
    }
    window.scrollTo(0, 0);
    if (toTitle) document.querySelector<HTMLElement>("h1")?.focus();
    else if (lost) document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
  }, [pathname, navigation, toTitle]);

  const sidebar = (
    <Sidebar
      value={inSettings ? `${base}/settings` : inPlayers ? `${base}/players` : inAccount ? "/account" : pathname}
      drawerBelow={flat ? 1025 : 641}
      open={navOpenAt === key}
      onOpenChange={(open) => setNavOpenAt(open ? key : null)}
      label={t("nav.label")}
      storageKey="specula-nav"
      defaultCollapsed={window.innerWidth < NAV_OPEN}
      labels={{
        collapse: t("shell.collapse"),
        expand: t("shell.expand"),
        resize: t("shell.resize"),
        open: t("shell.menu"),
        drawer: t("shell.drawer"),
        shortcut: t("shell.shortcut"),
      }}
      header={
        <span className="brand">
          <img src="/specula.svg" alt="" width={24} height={24} />
          Specula
        </span>
      }
      footer={
        <Sidebar.Group>
          {import.meta.env.DEV && <DevNavItem />}
          <Sidebar.Item value="/account" icon={<DrawnIcon icon={user} filled={inAccount} />} asChild>
            <Link to="/account">{t("nav.account")}</Link>
          </Sidebar.Item>
          <Sidebar.Item value="/settings" icon={<DrawnIcon icon={settings} filled={pathname === "/settings"} />} asChild>
            <Link to="/settings">{t("settings.title")}</Link>
          </Sidebar.Item>
          <Sidebar.Item icon={<DrawnIcon icon={logout} />} onSelect={() => void attempt(signOut)}>
            {t("nav.signOut")}
          </Sidebar.Item>
        </Sidebar.Group>
      }
    >
      <Sidebar.Group>
        <Sidebar.Item value="/servers" icon={<DrawnIcon icon={serverIcon} filled={pathname === "/servers"} />} asChild>
          <Link to="/servers">{t("nav.servers")}</Link>
        </Sidebar.Item>
        {listed.map((one) => (
          <ServerMenu key={one.id} server={one} onRemoved={() => onRemoved(one.id)}>
            <Sidebar.Item
              className="navServer"
              value={`server:${one.id}`}
              data-open={one.id === server?.id || undefined}
              icon={<ServerTile server={one} size="sm" status={one.state === "online" ? "online" : undefined} />}
              asChild
            >
              <Link to={`/servers/${one.id}`}>{one.name}</Link>
            </Sidebar.Item>
          </ServerMenu>
        ))}
        {folds && (
          <Sidebar.Item icon={<DrawnIcon icon={unfolded ? chevronUp : chevronDown} />} onSelect={() => setUnfolded(!unfolded)}>
            {unfolded ? t("nav.fewer") : t("nav.more", { count: servers.length - NAV_SERVERS })}
          </Sidebar.Item>
        )}
      </Sidebar.Group>
      {server && (
        <Sidebar.Group label={server.name}>
          <Sidebar.Item value={base} icon={<DrawnIcon icon={grid} filled={pathname === base} />} asChild>
            <Link to={base}>{t("nav.overview")}</Link>
          </Sidebar.Item>
          {manage && (
            <Sidebar.Item value={`${base}/console`} icon={<DrawnIcon icon={terminal} filled={pathname === `${base}/console`} />} asChild>
              <Link to={`${base}/console`}>{t("nav.console")}</Link>
            </Sidebar.Item>
          )}
          <Sidebar.Item value={`${base}/players`} icon={<DrawnIcon icon={users} filled={inPlayers} />} badge={waits.requests + waits.reports} badgeLabel={() => [waits.requests && t("nav.waiting", { count: waits.requests }), waits.reports && t("reports.open", { count: waits.reports })].filter(Boolean).join(", ")} asChild>
            <Link to={`${base}/players`}>{t("nav.players")}</Link>
          </Sidebar.Item>
          <Sidebar.Item value={`${base}/map`} icon={<DrawnIcon icon={mapPin} filled={pathname === `${base}/map`} />} asChild>
            <Link to={`${base}/map`}>{t("map.title")}</Link>
          </Sidebar.Item>
          {manage && (
            <>
              {server.mods && (
                <PassingEntry to={`${base}/mods`} current={pathname === `${base}/mods`} icon={puzzle}>
                  {modKind(server)}
                </PassingEntry>
              )}
              {discord.hasBot && (
                <PassingEntry to={`${base}/discord`} current={pathname === `${base}/discord`} icon={robot}>
                  {t("discord.title")}
                </PassingEntry>
              )}
              <Sidebar.Item value={`${base}/settings`} icon={<DrawnIcon icon={sliders} filled={inSettings} />} asChild>
                <Link to={`${base}/settings`}>{t("settings.server.title")}</Link>
              </Sidebar.Item>
            </>
          )}
        </Sidebar.Group>
      )}
    </Sidebar>
  );

  return (
    <AppShell
      ref={frame}
      sidebar={sidebar}
      labels={{ skip: t("shell.skip"), menu: t("shell.menu") }}
      header={
        <>
          <img className="barLogo" src="/specula.svg" alt="" width={24} height={24} />
          {server && (
            <Select
              label={t("nav.pickServer")}
              value={server.id}
              options={servers.map(({ id: value, name, state, accent, icon }) => ({ value, label: name, hint: t(`state.${state}`), leading: <ServerTile server={{ name, accent, icon }} size="sm" /> }))}
              // The same page of the other server.
              onValueChange={(next) => void navigate(pathname.replace(base, `/servers/${next}`))}
            />
          )}
          <span className="headerEnd">
            {isSample && <Badge variant="outline">{t("nav.sample")}</Badge>}
            <LanguagePicker />
          </span>
        </>
      }
    >
      {lost && (
        <Failed className="lostLine" again={reconnect} trying={connecting}>
          {t("load.lost")}
        </Failed>
      )}
      <Outlet context={discord} />
      <WhenDialog />
      <BanDialog />
      <PasswordDialog />
      <RestoreEnd />
    </AppShell>
  );
}
