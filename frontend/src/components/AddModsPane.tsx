import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";

import { modFolder, shownName } from "../../../shared/mods.ts";
import type { Server } from "../api";
import { retryMod, uploadMods, uploadsOf, type Refused } from "../modUploads";
import { modSize } from "../mods";
import BackupButton from "./BackupButton";
import Alert from "./beyond/primitives/alert";
import FileDropZone from "./beyond/primitives/fileDropZone";
import UploadList from "./beyond/primitives/uploadList";
import { LOCK } from "./ModsPane";
import Pane from "./Pane";

const SHOWN = 5;
const nothing = () => "";
const onlyJars = (input: HTMLInputElement | null) => input?.setAttribute("accept", ".jar");

/** Takes the files, shows them on their way, and says what a mod is. */
export default function AddModsPane({ server, locked }: { server: Server; locked: boolean }) {
  const { t } = useTranslation();
  const [refused, setRefused] = useState<Refused[]>([]);
  const uploads = uploadsOf(server.id);
  const items = useSyncExternalStore(uploads.subscribe, uploads.getItems);
  const now = items.find(({ status }) => status === "uploading");

  // What is done goes with the page, what failed waits for the next visit.
  useEffect(() => uploads.clear, [uploads]);

  return (
    <Pane title={t(`mods.add.${modFolder(server.type) ?? "mods"}`)} action={<BackupButton server={server} />} fill={false}>
      <div className="addMods__body">
        <p>
          {t("mods.trust")} {t("mods.backupFirst")}
        </p>
        <FileDropZone
          // Only for the picker: what is left out is said below, each with its reason.
          inputRef={onlyJars}
          multiple
          value={[]}
          disabled={locked}
          aria-describedby={locked ? LOCK : undefined}
          dropLabel={t("mods.drop")}
          buttonLabel={t("mods.choose")}
          noneLabel=""
          successLabel=""
          errorLabel=""
          chosenLabel={nothing}
          onFiles={(files) => setRefused(uploadMods(server.id, files))}
        />
        <Alert tone="danger" open={refused.length > 0} title={t("mods.leftOut", { count: refused.length })} onDismiss={() => setRefused([])} dismissLabel={t("mods.dismiss")}>
          <ul className="addMods__refused">
            {refused.slice(0, SHOWN).map(({ name, why }, i) => (
              <li key={i}>
                <span className="selectable">{shownName(name)}</span>
                <span>{why}</span>
              </li>
            ))}
            {refused.length > SHOWN && <li>{t("mods.moreLeftOut", { count: refused.length - SHOWN })}</li>}
          </ul>
        </Alert>
        <UploadList
          items={items}
          label={t("mods.uploads")}
          formatSize={modSize}
          summaryLabel={(done, total) => t("mods.summary", { done, total })}
          queuedLabel={t("mods.queued")}
          doneLabel={t("mods.done")}
          failedLabel={t("mods.broke")}
          cancelledLabel={t("mods.cancelled")}
          cancelLabel={t("mods.cancel")}
          retryLabel={t("load.again")}
          removeLabel={t("mods.dismiss")}
          clearLabel={t("mods.clear")}
          // The messages say it, on every page.
          failedAnnouncement={nothing}
          finishedLabel={nothing}
          onCancel={uploads.cancel}
          onRetry={(id) => void retryMod(server.id, id)}
          onRemove={uploads.remove}
          onClear={items.length > 1 ? uploads.clear : undefined}
        />
        <span role="status" className="sr-only">
          {now && t("mods.progress", { name: now.name, percent: Math.floor((now.progress ?? 0) * 4) * 25 })}
        </span>
      </div>
    </Pane>
  );
}
