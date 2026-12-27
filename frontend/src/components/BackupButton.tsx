import { useState } from "react";
import { useTranslation } from "react-i18next";

import { askFirst, attempt } from "../actions";
import { api, type Server } from "../api";
import Button from "./beyond/primitives/button";

export default function BackupButton({ server }: { server: Server }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!(await askFirst(server, "backups.stopTitle", t("backups.create")))) return;
    setBusy(true);
    await attempt(() => api.createBackup(server.id), { done: t("backups.created"), failed: t("backups.failed") });
    setBusy(false);
  };

  return (
    <Button size="sm" tone="secondary" keepLabel status={busy ? "loading" : "idle"} onClick={() => void create()}>
      {t("backups.create")}
    </Button>
  );
}
