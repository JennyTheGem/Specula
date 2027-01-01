import { Fragment, lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, Route, Routes, useLocation, useMatch, useParams } from "react-router";

import { barColor, pageTokens } from "./accent";
import AccountArea from "./components/AccountArea";
import Backdrop from "./components/Backdrop";
import { DialogHost } from "./components/beyond/primitives/dialog";
import { toast } from "./components/beyond/primitives/toast";
import BeyondProvider from "./components/beyond/provider/BeyondProvider";
import Starting from "./components/Starting";
import { DevStage } from "./dev/DevParts";
import { useLook } from "./look";
import { usePublicAccent } from "./publicAccent";
import Account from "./screens/Account";
import Accounts from "./screens/Accounts";
import Activity from "./screens/Activity";
import Console from "./screens/Console";
import Discord from "./screens/Discord";
import Join from "./screens/Join";
import JoinAnswer from "./screens/JoinAnswer";
import Login from "./screens/Login";
import MapPage from "./screens/MapPage";
import Mods from "./screens/Mods";
import OwnPassword from "./screens/OwnPassword";
import Overview from "./screens/Overview";
import Player from "./screens/Player";
import Players from "./screens/Players";
import ReportPage from "./screens/ReportPage";
import Servers from "./screens/Servers";
import ServerMap from "./screens/ServerMap";
import ServerSettings from "./screens/ServerSettings";
import Settings from "./screens/Settings";
import Setup from "./screens/Setup";
import Shell from "./screens/Shell";
import StatusPage from "./screens/StatusPage";
import { askWho, connect, reconnect, useAccount, useCan, useStore } from "./store";
import { showTheme } from "./theme";
import { useLive } from "./useLive";

const DevTools = import.meta.env.DEV ? lazy(() => import("./dev/DevTools")) : null;
const Stage = import.meta.env.DEV ? DevStage : Fragment;

/** How long it waits before it connects again by itself. */
const AGAIN = 15_000;

const NEW_PASSWORD = "/new-password";

function ToNewPassword() {
  const { pathname, search, hash, state } = useLocation();
  // The sign in page knows already what was asked for.
  return <Navigate to={NEW_PASSWORD} state={pathname === "/login" ? state : { from: pathname + search + hash }} replace />;
}

/** To the page that was asked for before the password or the sign in. */
function Onward() {
  const from: unknown = useLocation().state?.from;
  // Two slashes would lead to another host.
  return <Navigate to={typeof from === "string" && /^\/(?!\/)/.test(from) ? from : "/servers"} replace />;
}

/** A page only for who manages the server in the address, everyone else gets to its dashboard. */
function Managed({ children }: { children: ReactNode }) {
  return useCan(useParams().id)("manage") ? children : <Navigate to=".." relative="path" replace />;
}

function Pages() {
  const status = useStore((s) => s.session?.status);
  const account = useAccount();
  // Nothing of the servers before the person has a password of their own.
  const live = account?.ownPassword ? account.id : undefined;
  const manage = useCan()("manage");
  const connects = useStore((s) => s.connects);
  const { failed, again, trying } = useLive(askWho, undefined, null);

  const { pathname, search, hash } = useLocation();
  // Whoever signs in next does not get the page that the last one had open.
  const [known, setKnown] = useState(false);
  if (account && !known) setKnown(true);

  const down = useStore((s) => s.lost && !s.connecting);

  useEffect(() => (live ? connect() : undefined), [live, connects]);
  useEffect(() => {
    if (!down || !live) return;
    const timer = setTimeout(reconnect, AGAIN);
    return () => clearTimeout(timer);
  }, [down, live]);

  if (!status) return <Starting failed={failed} again={again} trying={trying} />;
  if (status !== "signedIn") {
    const page = status === "setup" ? "/setup" : "/login";
    return (
      <Routes>
        <Route path={page} element={status === "setup" ? <Setup /> : <Login />} />
        <Route path="*" element={<Navigate to={page} state={known ? null : { from: pathname + search + hash }} replace />} />
      </Routes>
    );
  }
  if (!live) {
    return (
      <Routes>
        <Route path={NEW_PASSWORD} element={<OwnPassword key={account?.id} />} />
        <Route path="*" element={<ToNewPassword />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route path={NEW_PASSWORD} element={<Onward />} />
      <Route path="/login" element={<Onward />} />
      {/* Nothing that was typed or open goes to the next person. */}
      <Route element={<Shell key={live} />}>
        <Route path="/servers" element={<Servers />} />
        <Route path="/servers/:id" element={<Overview />} />
        <Route path="/servers/:id/console" element={<Managed><Console /></Managed>} />
        <Route path="/servers/:id/players" element={<Players />} />
        <Route path="/servers/:id/players/:name" element={<Player />} />
        <Route path="/servers/:id/map" element={<ServerMap />} />
        <Route path="/servers/:id/mods" element={<Managed><Mods /></Managed>} />
        <Route path="/servers/:id/discord" element={<Managed><Discord /></Managed>} />
        <Route path="/servers/:id/settings/:tab?" element={<Managed><ServerSettings /></Managed>} />
        <Route element={<AccountArea />}>
          <Route path="/account" element={<Account />} />
          {manage && <Route path="/accounts" element={<Accounts />} />}
          {manage && <Route path="/activity" element={<Activity />} />}
        </Route>
        <Route path="/settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<Navigate to="/servers" replace />} />
    </Routes>
  );
}

export default function App() {
  const { t, i18n } = useTranslation();
  const { theme, accent, glass } = useLook();
  const { pathname } = useLocation();
  const account = useAccount()?.id;
  // What was said is for whoever was signed in then.
  useEffect(() => () => toast.clear(), [account]);
  const inApp = useMatch("/servers/:id/*")?.params.id;
  const onMap = useMatch("/map/:id")?.params.id;
  const opened = inApp ?? onMap;
  const publicAccent = usePublicAccent((s) => s.accent);
  const serverAccent = useStore((s) => publicAccent ?? s.servers.find((server) => server.id === opened)?.accent ?? null);
  const tokens = useMemo(() => ({ ...pageTokens(accent, serverAccent), "--see-through": String(glass) }), [accent, serverAccent, glass]);
  useLayoutEffect(() => showTheme(theme), [theme]);
  useLayoutEffect(() => document.querySelector('meta[name="theme-color"]')?.setAttribute("content", barColor(serverAccent ?? accent, theme)), [accent, serverAccent, theme]);
  return (
    <BeyondProvider persist="specula-settings" dialogs={false} tokens={tokens} locale={i18n.resolvedLanguage} toast={{ reachLabel: t("toast.reach"), queuedLabel: (total) => t("toast.more", { total }) }}>
      <Backdrop />
      <Stage>
        <Routes>
          <Route path="/join/:token/*" element={<Join />} />
          <Route path="/join/answer/:token" element={<JoinAnswer />} />
          <Route path="/status/:id" element={<StatusPage />} />
          <Route path="/map/:id" element={<MapPage />} />
          <Route path="/report/:id" element={<ReportPage />} />
          <Route path="*" element={<Pages />} />
        </Routes>
      </Stage>
      {/* A new page answers an open question with no, and so does someone else who signs in. */}
      <DialogHost key={`${account} ${pathname}`} />
      {DevTools && (
        <Suspense>
          <DevTools />
        </Suspense>
      )}
    </BeyondProvider>
  );
}
