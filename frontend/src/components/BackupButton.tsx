import { useTranslation } from "react-i18next";

import { isHeld, run } from "../actions";
import { api, type Server } from "../api";
import { backupTime } from "../backups";
import { useRunning } from "../store";
import { askWhen } from "../when";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { archive } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";

export default function BackupButton({ server }: { server: Server }) {
  const { t, i18n } = useTranslation();
  const { id, backingUp, restoring } = server;
  const held = isHeld(server);
  const key = `${id}/backup`;
  const starting = useRunning()(key) !== undefined && !backingUp;

  const create = () => run(key, "backup", () => api.createBackup(id), { done: t("backups.created"), failed: t("backups.failed") });

  return (
    <Button
      size="sm"
      tone="secondary"
      icon={<DrawnIcon icon={archive} dashed={held} />}
      status={starting ? "loading" : "idle"}
      disabled={held}
      focusableWhenDisabled
      tooltip={restoring ? t("restoring.label", { when: backupTime(restoring.at, i18n.resolvedLanguage) }) : backingUp && t("backingUp.again")}
      onClick={() => askWhen(server, "backup", create)}
    >
      {t("backups.create")}
    </Button>
  );
}
