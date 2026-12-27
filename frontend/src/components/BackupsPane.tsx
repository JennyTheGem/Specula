import { useState } from "react";
import { useTranslation } from "react-i18next";

import { askFirst, attempt, attemptInRow } from "../actions";
import { api, type Backup, type Server } from "../api";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { download, trash } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import ContextMenu from "./beyond/primitives/contextMenu";
import { confirm } from "./beyond/primitives/dialog";
import ListRow from "./beyond/primitives/listRow";
import RelativeTime from "./beyond/primitives/relativeTime";
import Pane from "./Pane";

export default function BackupsPane({ server }: { server: Server }) {
  const { id, backups } = server;
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const when = (at: number) => new Date(at).toLocaleString(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" });
  const size = (gb: number) => gb.toLocaleString(i18n.resolvedLanguage, { maximumFractionDigits: 1 });

  const create = async () => {
    if (!(await askFirst(server, "backups.stopTitle", t("backups.create")))) return;
    setBusy(true);
    await attempt(() => api.createBackup(id), { done: t("backups.created"), failed: t("backups.failed") });
    setBusy(false);
  };

  const remove = async (from: Element, { id: backup, at }: Backup) => {
    const sure = await confirm({
      title: t("backups.deleteTitle"),
      description: t("backups.deleteHint", { when: when(at) }),
      confirmLabel: t("backups.delete"),
      cancelLabel: t("power.cancel"),
      destructive: true,
    });
    if (sure) await attemptInRow(from, () => api.deleteBackup(id, backup), { done: t("backups.deleted") });
  };

  return (
    <Pane
      title={t("backups.title")}
      note={
        backups.length > 0 ? (
          <>
            {t("backups.latest")} <RelativeTime date={backups[0].at} />
          </>
        ) : undefined
      }
      action={
        <Button size="sm" tone="secondary" keepLabel status={busy ? "loading" : "idle"} onClick={() => void create()}>
          {t("backups.create")}
        </Button>
      }
      list={
        backups.length === 0 ? (
          <p className="pane__empty">{t("backups.none")}</p>
        ) : (
          <ListRow.Group>
            {backups.map((backup) => (
              <ContextMenu
                key={backup.id}
                label={when(backup.at)}
                items={(row) => [
                  { id: "download", label: t("menu.download"), icon: <DrawnIcon icon={download} />, onSelect: () => row.closest("li")?.querySelector<HTMLElement>("a[download]")?.click() },
                  { id: "delete", label: t("backups.delete"), icon: <DrawnIcon icon={trash} />, tone: "danger", onSelect: () => void remove(row, backup) },
                ]}
              >
                <ListRow
                  className="playerRow"
                  title={when(backup.at)}
                  description={t(backup.automatic ? "backups.automatic" : "backups.manual", { size: size(backup.size) })}
                  showActions="always"
                  actionsLabel={when(backup.at)}
                  actions={
                    <>
                      <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={download} />} label={t("backups.download", { when: when(backup.at) })} asChild>
                        <a href={backup.url} download={`${id}-${backup.id}`} />
                      </Button>
                      <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={trash} />} label={t("backups.deleteName", { when: when(backup.at) })} onClick={(event) => void remove(event.currentTarget, backup)} />
                    </>
                  }
                />
              </ContextMenu>
            ))}
          </ListRow.Group>
        )
      }
    />
  );
}
