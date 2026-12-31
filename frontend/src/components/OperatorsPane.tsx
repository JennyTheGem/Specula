import { useId } from "react";
import { useTranslation } from "react-i18next";

import { modFolder } from "../../../shared/mods.ts";
import type { Server } from "../api";
import { deopLock } from "../operators";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { close } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import { usePlayer } from "./playerActions";
import { PlayersPane } from "./PlayerPanes";

/** Who is an operator in the game, only for those who manage the server. */
export default function OperatorsPane({ server }: { server: Server }) {
  const { id, operators, type } = server;
  const { t } = useTranslation();
  const { runs, looks, deop, menu, discordOf } = usePlayer(server);
  const whyId = useId();
  const why = operators.length ? deopLock(server) : null;

  return (
    <PlayersPane
      serverId={id}
      className="pane--requests"
      title={t("operators.title")}
      note={t("players.count", { count: operators.length })}
      empty={t("operators.none")}
      hint={t(modFolder(type) === "plugins" ? "operators.hintPlugins" : "operators.hint")}
      rows={operators.map((name) => {
        const look = looks(name, "deop", why !== null);
        return {
          name,
          discord: discordOf(name),
          menu: menu(name),
          waits: runs(name)?.late && runs(name)?.act !== "deop",
          actions: <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={close} dashed={look.disabled} />} label={t("operators.takeName", { name })} tooltipSide="left" aria-describedby={why ? whyId : undefined} onClick={(event) => void deop(event.currentTarget, name)} {...look} />,
        };
      })}
    >
      {why && (
        <p id={whyId} className="meta pane__hint">
          {why}
        </p>
      )}
    </PlayersPane>
  );
}
