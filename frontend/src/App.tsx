import { Fragment, lazy, Suspense, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, Route, Routes } from "react-router";

import { api } from "./api";
import Backdrop from "./components/Backdrop";
import BeyondProvider from "./components/beyond/provider/BeyondProvider";
import { customTheme } from "./components/beyond/themes";
import { DevStage } from "./dev/DevParts";
import { useLook } from "./look";
import Accounts from "./screens/Accounts";
import Console from "./screens/Console";
import Join from "./screens/Join";
import Login from "./screens/Login";
import Overview from "./screens/Overview";
import Players from "./screens/Players";
import Servers from "./screens/Servers";
import ServerSettings from "./screens/ServerSettings";
import Settings from "./screens/Settings";
import Setup from "./screens/Setup";
import Shell from "./screens/Shell";
import { connect, setSession, useAccount, useCan, useStore } from "./store";

const DevTools = import.meta.env.DEV ? lazy(() => import("./dev/DevTools")) : null;
const Stage = import.meta.env.DEV ? DevStage : Fragment;

function Pages() {
  const status = useStore((s) => s.session?.status);
  const account = useAccount()?.id;
  const manage = useCan()("manage");

  useEffect(() => {
    api.session().then(setSession, () => setSession({ status: "signedOut" }));
  }, []);
  useEffect(() => (account ? connect() : undefined), [account]);

  if (!status) return null;
  if (status !== "signedIn") {
    const page = status === "setup" ? "/setup" : "/login";
    return (
      <Routes>
        <Route path={page} element={status === "setup" ? <Setup /> : <Login />} />
        <Route path="*" element={<Navigate to={page} replace />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route path="/servers" element={<Servers />} />
        <Route path="/servers/:id" element={<Overview />} />
        <Route path="/servers/:id/console" element={manage ? <Console /> : <Navigate to=".." relative="path" replace />} />
        <Route path="/servers/:id/players" element={<Players />} />
        <Route path="/servers/:id/settings" element={manage ? <ServerSettings /> : <Navigate to=".." relative="path" replace />} />
        {manage && <Route path="/accounts" element={<Accounts />} />}
        <Route path="/settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<Navigate to="/servers" replace />} />
    </Routes>
  );
}

export default function App() {
  const { t, i18n } = useTranslation();
  const { accent, glass } = useLook();
  const tokens = useMemo(() => ({ ...(accent && customTheme({ accent })), "--see-through": String(glass) }), [accent, glass]);
  return (
    <BeyondProvider persist="specula-settings" tokens={tokens} locale={i18n.resolvedLanguage} toast={{ reachLabel: t("toast.reach"), queuedLabel: (total) => t("toast.more", { total }) }}>
      <Backdrop />
      <Stage>
        <Routes>
          <Route path="/join/:token" element={<Join />} />
          <Route path="*" element={<Pages />} />
        </Routes>
      </Stage>
      {DevTools && (
        <Suspense>
          <DevTools />
        </Suspense>
      )}
    </BeyondProvider>
  );
}
