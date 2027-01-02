import { useId } from "react";
import { useTranslation } from "react-i18next";

import { versionChange } from "../../../shared/minecraftVersions.ts";
import { isHeld, isStopped, run } from "../actions";
import { api, type Backup, type Server } from "../api";
import { backupSize, backupTime } from "../backups";
import { modKind } from "../mods";
import { useRunning, useStore } from "../store";
import { askSure } from "../sure";
import BackingUp from "./BackingUp";
import BackupButton from "./BackupButton";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { download, history, trash } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import ContextMenu from "./beyond/primitives/contextMenu";
import ListRow from "./beyond/primitives/listRow";
import RelativeTime from "./beyond/primitives/relativeTime";
import KeepFocus from "./KeepFocus";
import Pane from "./Pane";

export default function BackupsPane({ server }: { server: Server }) {
  const { id, name, backups, backingUp, restoring, restored } = server;
  const { t, i18n } = useTranslation();
  const running = useRunning();
  const keyOf = (backup: Backup) => `${id}/backup:${backup.id}`;
  const when = (at: number) => backupTime(at, i18n.resolvedLanguage);

  const held = isHeld(server);
  const whyId = useId();
  const runs = restoring ? t("restoring.label", { when: when(restoring.at) }) : backingUp ? t("backingUp.label") : null;
  // One line on the page says it for every row.
  const why = runs ?? (isStopped(server) ? undefined : t("backups.restoreStopFirst", { name }));
  const restoreKey = `${id}/restore`;
  const asking = running(restoreKey);

  const restore = async (from: Element, { id: backupId, at, ran }: Backup) => {
    const ranText = ({ type, version }: Pick<Server, "type" | "version">) => `${type} ${version}`;
    const question = {
      title: t("backups.restoreTitle"),
      description: (
        <span className="restoreQuestion">
          <span>{t("backups.restoreWorld", { name, when: when(at) })}</span>
          <span>{t("backups.restoreStays")}</span>
          {server.mods && <span>{t("backups.restoreMods", { kind: modKind(server) })}</span>}
          {ran && ranText(ran) !== ranText(server) && <span>{t(versionChange(ran, server) === "older" ? "backups.restoreNewer" : "backups.restoreVersion", { then: ranText(ran), now: ranText(server), version: ran.version })}</span>}
          {!ran && <span>{t("backups.restoreUnknown", { now: ranText(server) })}</span>}
          <span>{t("backups.restoreKept")}</span>
        </span>
      ),
      confirmLabel: t("backups.restore"),
      destructive: true,
    };
    const send = async () => {
      let began = false;
      const unsubscribe = useStore.subscribe(({ real }) => void (began ||= real.find((one) => one.id === id)?.restoring?.id === backupId));
      try {
        await api.restoreBackup(id, backupId);
      } catch (error) {
        // It began, and can be over by now: only the answer got lost.
        if (!began) throw error;
      } finally {
        unsubscribe();
      }
    };
    // RestoreEnd tells how it went.
    if (await askSure(question)) await run(restoreKey, backupId, send, { failed: t("backups.restoreFailed", { name, when: when(at) }), question }, from);
  };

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
          <BackingUp id={runs ? whyId : undefined}>{runs}</BackingUp>
          {!runs && restored && <p className="meta pane__hint">{t(restored.worked ? "backups.lastRestored" : "backups.lastFailed", { when: when(restored.of) })}</p>}
          {!runs && why && backups.length > 0 && (
            <p id={whyId} className="meta pane__hint">
              {why}
            </p>
          )}
          {backups.length === 0 ? (
            !held && <p className="pane__empty">{t("backups.none")}</p>
          ) : (
            <ListRow.Group>
              {backups.map((backup) => {
                const now = running(keyOf(backup));
                const button = (act: "download" | "delete") => ({ status: now?.act === act ? "loading" : "idle", disabled: now?.late && now.act !== act, focusableWhenDisabled: true }) as const;
                const isIt = restoring?.id === backup.id || asking?.act === backup.id;
                const restoreOff = !isIt && (why !== undefined || now?.late || asking?.late);
                const noRestore = why !== undefined || Boolean(asking) || Boolean(now);
                const noDelete = restoring !== null || Boolean(now);
                const label = (text: string) => (why ? <>{text}<span className="serverList__why">{why}</span></> : undefined);
                return (
                  <ContextMenu
                    key={backup.id}
                    label={when(backup.at)}
                    items={(row) => [
                      { id: "restore", label: t("backups.restore"), content: label(t("backups.restore")), icon: <DrawnIcon icon={history} dashed={noRestore} />, disabled: noRestore, onSelect: () => void restore(row, backup) },
                      { id: "download", label: t("menu.download"), icon: <DrawnIcon icon={download} dashed={Boolean(now)} />, disabled: Boolean(now), onSelect: () => void save(backup) },
                      { id: "delete", label: t("backups.delete"), content: restoring ? label(t("backups.delete")) : undefined, icon: <DrawnIcon icon={trash} dashed={noDelete} />, disabled: noDelete, tone: "danger", onSelect: () => void remove(row, backup) },
                    ]}
                  >
                    <ListRow
                      className="playerRow backupRow"
                      title={when(backup.at)}
                      description={t(backup.automatic ? "backups.automatic" : "backups.manual", { size: backupSize(backup.size, i18n.resolvedLanguage) })}
                      showActions="always"
                      actionsLabel={when(backup.at)}
                      actions={
                        <>
                          <KeepFocus />
                          <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={history} dashed={restoreOff} />} label={t("backups.restoreName", { when: when(backup.at) })} status={isIt ? "loading" : "idle"} disabled={restoreOff} focusableWhenDisabled aria-describedby={why && whyId} onClick={(event) => void restore(event.currentTarget, backup)} />
                          <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={download} dashed={button("download").disabled} />} label={t("backups.download", { when: when(backup.at) })} {...button("download")} onClick={() => void save(backup)} />
                          <Button shape="square" size="sm" tone="ghost" icon={<DrawnIcon icon={trash} dashed={restoring !== null || button("delete").disabled} />} label={t("backups.deleteName", { when: when(backup.at) })} {...button("delete")} disabled={restoring !== null || button("delete").disabled} aria-describedby={restoring ? whyId : undefined} onClick={(event) => void remove(event.currentTarget, backup)} />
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
