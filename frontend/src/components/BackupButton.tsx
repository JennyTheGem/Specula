import { useTranslation } from "react-i18next";

import { run } from "../actions";
import { api, type Server } from "../api";
import { useRunning } from "../store";
import { askWhen } from "../when";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { archive } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";

export default function BackupButton({ server }: { server: Server }) {
  const { t } = useTranslation();
  const { id, backingUp } = server;
  const key = `${id}/backup`;
  const starting = useRunning()(key) !== undefined && !backingUp;

  const create = () => run(key, "backup", () => api.createBackup(id), { done: t("backups.created"), failed: t("backups.failed") });

  return (
    <Button
      size="sm"
      tone="secondary"
      icon={<DrawnIcon icon={archive} dashed={backingUp} />}
      status={starting ? "loading" : "idle"}
      disabled={backingUp}
      focusableWhenDisabled
      tooltip={backingUp && t("backingUp.again")}
      onClick={() => askWhen(server, "backup", create)}
    >
      {t("backups.create")}
    </Button>
  );
}
