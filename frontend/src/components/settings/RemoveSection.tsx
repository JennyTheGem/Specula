import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { isHeld, isStopped, removeKey, removeServer } from "../../actions";
import type { Server } from "../../api";
import { useCan, useRunning, useStore } from "../../store";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { trash } from "../beyond/icons/plain";
import Button from "../beyond/primitives/button";

/** Only for overall admins. */
export default function RemoveSection({ server }: { server: Server }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const why = useId();
  const { id, name, restoring } = server;
  const stopped = isStopped(server);
  const removing = useRunning()(removeKey(server)) !== undefined;
  const removable = stopped && !isHeld(server);
  const removes = useCan()("manage");

  // Gone from the page while the server is still there: someone went elsewhere.
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = useStore.getState().servers.some((s) => s.id === id);
    };
  }, [id]);

  const remove = async (from: Element) => {
    if ((await removeServer(from, server)) && !left.current) await navigate("/servers", { state: { toTitle: true } });
  };

  if (!removes) return null;
  return (
    <section className="settings" aria-labelledby="settings-remove">
      <h2 id="settings-remove">{t("servers.remove")}</h2>
      <div className="settings__row settings__remove">
        <p id={why}>{t(removable ? "servers.removeHint" : !stopped ? "servers.removeStopFirst" : restoring ? "restoring.remove" : "backingUp.remove", { name })}</p>
        <Button tone="secondary" icon={<DrawnIcon icon={trash} dashed={!removable} />} disabled={!removable} focusableWhenDisabled aria-describedby={why} status={removing ? "loading" : "idle"} onClick={(event) => void remove(event.currentTarget)}>
          {t("servers.remove")}
        </Button>
      </div>
    </section>
  );
}
