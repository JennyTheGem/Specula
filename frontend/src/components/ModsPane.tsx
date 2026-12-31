import { memo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { ModFile } from "../../../shared/mods.ts";
import { instant, run } from "../actions";
import { api, type Server } from "../api";
import { lockNow, modKind } from "../mods";
import { useStore, type Running } from "../store";
import { askSure } from "../sure";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { check, close, trash } from "./beyond/icons/plain";
import Button, { Switch } from "./beyond/primitives/button";
import ContextMenu from "./beyond/primitives/contextMenu";
import ListRow from "./beyond/primitives/listRow";
import Pane from "./Pane";
import PaneSearch from "./PaneSearch";

/** The id of the line that says why nothing can be changed. */
export const LOCK = "mods-lock";

type Props = { serverId: string; file: ModFile; locked: boolean; running?: Running };

const ModRow = memo(function ModRow({ serverId, file: { name, size, on, ours }, locked, running }: Props) {
  const { t, i18n } = useTranslation();
  const digits = size < 10_000_000 ? 1 : 0;
  const mb = (Math.max(size, 100_000) / 1_000_000).toLocaleString(i18n.resolvedLanguage, { maximumFractionDigits: digits });
  const title = <span className="selectable">{name}</span>;
  if (ours) return <ListRow className="playerRow modRow" title={title} description={t("mods.ours", { size: mb })} />;

  const why = locked ? LOCK : undefined;
  const off = locked || running !== undefined;

  const turn = (to: boolean) =>
    void instant(serverId, {
      key: `mod:${name}`,
      apply: ({ mods }) => (mods?.some((one) => one.name === name && one.on !== to) ? { mods: mods.map((one) => (one.name === name ? { ...one, on: to } : one)) } : null),
      send: () => api.switchMod(serverId, name, to),
      failed: t(to ? "mods.onFailed" : "mods.offFailed", { name }),
    });

  const remove = async (from: Element) => {
    const question = { title: t("mods.deleteTitle", { name }), description: t("mods.deleteHint"), confirmLabel: t("backups.delete"), destructive: true };
    if (!(await askSure(question))) return;
    await run(`${serverId}/mod:${name}`, "delete", () => api.removeMod(serverId, name), { done: t("mods.deleted", { name }), failed: () => lockNow(serverId) ?? t("mods.deleteFailed", { name }), question }, from);
  };

  return (
    <ContextMenu
      label={name}
      items={(row) => [
        { id: "turn", label: t(on ? "mods.turnOff" : "mods.turnOn"), icon: <DrawnIcon icon={on ? close : check} dashed={off} />, disabled: off, onSelect: () => turn(!on) },
        { id: "delete", label: t("backups.delete"), icon: <DrawnIcon icon={trash} dashed={off} />, disabled: off, tone: "danger", onSelect: () => void remove(row) },
      ]}
    >
      <ListRow
        className="playerRow modRow"
        data-off={!on || undefined}
        title={title}
        description={t(on ? "mods.size" : "mods.sizeOff", { size: mb })}
        showActions="always"
        actionsLabel={name}
        actions={
          <>
            <Switch label={t("mods.use", { name })} checked={on} disabled={locked || running?.late} aria-describedby={why} onCheckedChange={turn} />
            <Button
              shape="square"
              size="sm"
              tone="ghost"
              icon={<DrawnIcon icon={trash} dashed={locked} />}
              label={t("mods.deleteName", { name })}
              tooltipSide="left"
              status={running ? "loading" : "idle"}
              disabled={locked}
              focusableWhenDisabled
              aria-describedby={why}
              onClick={(event) => void remove(event.currentTarget)}
            />
          </>
        }
      />
    </ContextMenu>
  );
});

/** Every file with its switch. */
export default function ModsPane({ server, mods, locked }: { server: Server; mods: ModFile[]; locked: boolean }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const running = useStore((s) => s.running);
  const kind = modKind(server);
  const wanted = query.trim().toLowerCase();
  const found = mods.filter(({ name }) => name.toLowerCase().includes(wanted));
  const off = mods.filter(({ on }) => !on).length;
  const keyOf = (name: string) => `${server.id}/mod:${name}`;

  return (
    <Pane
      title={kind}
      note={[t("mods.count", { count: mods.length }), off > 0 && t("mods.countOff", { count: off })].filter(Boolean).join(", ")}
      action={(mods.length > 0 || query !== "") && <PaneSearch list={kind} value={query} maxLength={100} onChange={setQuery} />}
      list={
        <>
          {found.length > 0 ? (
            <ListRow.Group>
              {found.map((file) => (
                <ModRow key={file.name} serverId={server.id} file={file} locked={locked} running={Object.hasOwn(running, keyOf(file.name)) ? running[keyOf(file.name)] : undefined} />
              ))}
            </ListRow.Group>
          ) : (
            <p className="pane__empty">{mods.length > 0 ? t("mods.noMatch", { query: query.trim() }) : t("mods.none", { kind })}</p>
          )}
          <span role="status" className="sr-only">
            {wanted && mods.length > 0 && t("mods.found", { count: found.length })}
          </span>
        </>
      }
    />
  );
}
