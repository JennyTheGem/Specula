import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import DrawnIcon from "../components/beyond/icons/DrawnIcon";
import { wrench } from "../components/beyond/icons/plain";
import Button from "../components/beyond/primitives/button";
import Sidebar from "../components/beyond/primitives/sidebar";
import { showDev, useDev } from "./open";

// The parts outside the panel. Each one is used behind import.meta.env.DEV.

export function DevStage({ children }: { children: ReactNode }) {
  return <Fragment key={useDev((s) => s.stage)}>{children}</Fragment>;
}

export function DevNavItem() {
  const { t } = useTranslation();
  const open = useDev((s) => s.open);
  return (
    <Sidebar.Item value="dev" data-dev-tools aria-pressed={open} icon={<DrawnIcon icon={wrench} />} onSelect={() => showDev(!open)}>
      {t("dev.title")}
    </Sidebar.Item>
  );
}

export function DevButton() {
  const { t } = useTranslation();
  const open = useDev((s) => s.open);
  return <Button shape="square" tone="ghost" data-dev-tools aria-pressed={open} icon={<DrawnIcon icon={wrench} />} label={t("dev.title")} onClick={() => showDev(!open)} />;
}
