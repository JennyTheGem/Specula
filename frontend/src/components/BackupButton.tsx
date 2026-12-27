import { useTranslation } from "react-i18next";

import { askFirst, attempt } from "../actions";
import { api, type Server } from "../api";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { archive } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";

export default function BackupButton({ server }: { server: Server }) {
  const { t } = useTranslation();
  const { id, backingUp } = server;

  const create = async () => {
    if (!(await askFirst(server, "backups.stopTitle", t("backups.create")))) return;
    await attempt(() => api.createBackup(id), { done: t("backups.created"), failed: t("backups.failed") });
  };

  return (
    <Button
      size="sm"
      tone="secondary"
      icon={<DrawnIcon icon={archive} dashed={backingUp} />}
      disabled={backingUp}
      focusableWhenDisabled
      tooltip={backingUp && t("backingUp.again")}
      onClick={() => void create()}
    >
      {t("backups.create")}
    </Button>
  );
}
