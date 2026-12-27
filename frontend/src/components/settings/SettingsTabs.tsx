import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { NavLink } from "react-router";

import DrawnIcon from "../beyond/icons/DrawnIcon";
import { warning } from "../beyond/icons/plain";
import Button from "../beyond/primitives/button";

type Props = { base: string; current: string; tabs: { path: string; label: string; changed: boolean; wrong: boolean }[] };

/** Links and no tablist, since each part is a page with its own address. */
export default function SettingsTabs({ base, current, tabs }: Props) {
  const { t } = useTranslation();
  const nav = useRef<HTMLElement>(null);
  // Only the row scrolls, never the page.
  useEffect(() => {
    const link = nav.current?.querySelector<HTMLElement>("[aria-current]");
    if (link) nav.current!.scrollLeft = link.offsetLeft - (nav.current!.clientWidth - link.offsetWidth) / 2;
  }, [current]);

  return (
    <nav ref={nav} className="settingsTabs" aria-label={t("settings.server.tabs")}>
      {tabs.map(({ path, label, changed, wrong }) => (
        <Button key={path} asChild tone="ghost" iconEnd={wrong ? <DrawnIcon icon={warning} /> : changed && <span className="settingsTabs__changed" />}>
          <NavLink to={path ? `${base}/${path}` : base} end>
            {label}
            {(wrong || changed) && <span className="sr-only">{t(wrong ? "setup.invalid" : "settings.server.unsaved")}</span>}
          </NavLink>
        </Button>
      ))}
    </nav>
  );
}
