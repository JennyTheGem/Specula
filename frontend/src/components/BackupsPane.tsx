import { useTranslation } from "react-i18next";

import { run } from "../actions";
import { api, type Backup, type Server } from "../api";
import { useRunning } from "../store";
import { askSure } from "../sure";
import BackingUp from "./BackingUp";
import BackupButton from "./BackupButton";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { download, trash } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import ContextMenu from "./beyond/primitives/contextMenu";
import ListRow from "./beyond/primitives/listRow";
import RelativeTime from "./beyond/primitives/relativeTime";
import Pane from "./Pane";

export default function BackupsPane({ server }: { server: Server }) {
  const { id, backups, backingUp } = server;
  const { t, i18n } = useTranslation();
  const running = useRunning();
  const keyOf = (backup: Backup) => `${id}/backup:${backup.id}`;
  const when = (at: number) => new Date(at).toLocaleString(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" });
  const size = (gb: number) => gb.toLocaleString(i18n.resolvedLanguage, { maximumFractionDigits: 1 });

  const remove = async (from: Element, backup: Backup) => {
    const question = {
      title: t("backups.deleteTitle"),
      description: t("backups.deleteHint", { when: when(backup.at) }),
      confirmLabel: t("backups.delete"),
      destructive: true,
    };
    if (await askSure(question)) await run(keyOf(backup), "delete", () => api.deleteBackup(id, backup.id), { done: t("backups.deleted"), failed: t("backups.deleteFailed"), question }, from);
  };

  const save = (backup: Backup) =>
    run(keyOf(backup), "download", async () => Object.assign(document.createElement("a"), { href: await api.backupLink(id, backup.id), download: `${id}-${backup.id}` }).click(), {
      failed: t("backups.downloadFailed"),
      question: { title: t("backups.downloadTitle"), description: t("backups.downloadHint", { when: when(backup.at) }), confirmLabel: t("menu.download") },
    });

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
      action={<BackupButton server={server} />}
      list={
        <>
          <BackingUp active={backingUp} />
          {backups.length === 0 ? (
            !backingUp && <p className="pane__empty">{t("backups.none")}</p>
          ) : (
            <ListRow.Group>
              {backups.map((backup) => {
                const now = running(keyOf(backup));
                const button = (act: "download" | "delete") => ({ status: now?.act === act ? "loading" : "idle", disabled: now?.late && now.act !== act, focusableWhenDisabled: true }) as const;
                return (
                  <ContextMenu
                    key={backup.id}
                    label={when(backup.at)}
                    items={(row) => [
                      { id: "download", label: t("menu.download"), icon: <DrawnIcon icon={download} dashed={Boolean(now)} />, disabled: Boolean(now), onSelect: () => void save(backup) },
                      { id: "delete", label: t("backups.delete"), icon: <DrawnIcon icon={trash} dashed={Boolean(now)} />, disabled: Boolean(now), tone: "danger", onSelect: () => void remove(row, backup) },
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
                          <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={download} dashed={button("download").disabled} />} label={t("backups.download", { when: when(backup.at) })} {...button("download")} onClick={() => void save(backup)} />
                          <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={trash} dashed={button("delete").disabled} />} label={t("backups.deleteName", { when: when(backup.at) })} {...button("delete")} onClick={(event) => void remove(event.currentTarget, backup)} />
                        </>
                      }
                    />
                  </ContextMenu>
                );
              })}
            </ListRow.Group>
          )}
        </>
      }
    />
  );
}
