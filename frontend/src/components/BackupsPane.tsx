import { useTranslation } from "react-i18next";

import { attempt, attemptInRow } from "../actions";
import { api, type Backup, type Server } from "../api";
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
  const when = (at: number) => new Date(at).toLocaleString(i18n.resolvedLanguage, { dateStyle: "medium", timeStyle: "short" });
  const size = (gb: number) => gb.toLocaleString(i18n.resolvedLanguage, { maximumFractionDigits: 1 });

  const remove = async (from: Element, { id: backup, at }: Backup) => {
    const question = {
      title: t("backups.deleteTitle"),
      description: t("backups.deleteHint", { when: when(at) }),
      confirmLabel: t("backups.delete"),
      destructive: true,
    };
    if (await askSure(question)) await attemptInRow(from, () => api.deleteBackup(id, backup), { done: t("backups.deleted"), question });
  };

  const save = ({ id: backup, at }: Backup) =>
    attempt(async () => Object.assign(document.createElement("a"), { href: await api.backupLink(id, backup), download: `${id}-${backup}` }).click(), {
      failed: t("backups.downloadFailed"),
      question: { title: t("backups.downloadTitle"), description: t("backups.downloadHint", { when: when(at) }), confirmLabel: t("menu.download") },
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
              {backups.map((backup) => (
                <ContextMenu
                  key={backup.id}
                  label={when(backup.at)}
                  items={(row) => [
                    { id: "download", label: t("menu.download"), icon: <DrawnIcon icon={download} />, onSelect: () => void save(backup) },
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
                        <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={download} />} label={t("backups.download", { when: when(backup.at) })} onClick={() => void save(backup)} />
                        <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={trash} />} label={t("backups.deleteName", { when: when(backup.at) })} onClick={(event) => void remove(event.currentTarget, backup)} />
                      </>
                    }
                  />
                </ContextMenu>
              ))}
            </ListRow.Group>
          )}
        </>
      }
    />
  );
}
