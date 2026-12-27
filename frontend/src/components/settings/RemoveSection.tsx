import { useId } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { isStopped, removeServer } from "../../actions";
import type { Server } from "../../api";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { trash } from "../beyond/icons/plain";
import Button from "../beyond/primitives/button";

export default function RemoveSection({ server }: { server: Server }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const why = useId();
  const { name, backingUp } = server;
  const stopped = isStopped(server);
  const removable = stopped && !backingUp;

  const remove = async (from: Element) => {
    if (!(await removeServer(from, server))) return;
    await navigate("/servers");
    // After the shell has moved focus to the page.
    requestAnimationFrame(() => document.querySelector<HTMLElement>("h1")?.focus());
  };

  return (
    <section className="settings" aria-labelledby="settings-remove">
      <h2 id="settings-remove">{t("servers.remove")}</h2>
      <div className="settings__row settings__remove">
        <p id={why}>{t(removable ? "servers.removeHint" : stopped ? "backingUp.remove" : "servers.removeStopFirst", { name })}</p>
        <Button tone="secondary" icon={<DrawnIcon icon={trash} dashed={!removable} />} disabled={!removable} focusableWhenDisabled aria-describedby={why} onClick={(event) => void remove(event.currentTarget)}>
          {t("servers.remove")}
        </Button>
      </div>
    </section>
  );
}
