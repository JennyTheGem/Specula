import { useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import Button from "../beyond/primitives/button";
import ChangeMark from "./ChangeMark";

type Props = { label: string; current: string; tabs: { to: string; label: string; changed?: boolean; wrong?: boolean }[] };

/** Links and no tablist, since each part is a page with its own address. `current` is the address of the open one. */
export default function SettingsTabs({ label: name, current, tabs }: Props) {
  const { t } = useTranslation();
  const nav = useRef<HTMLElement>(null);
  const before = useRef(current);
  // Only the row scrolls, never the page.
  useLayoutEffect(() => {
    const switched = before.current !== current;
    before.current = current;
    const link = nav.current?.querySelector<HTMLElement>("[aria-current]");
    if (!link) return;
    nav.current!.scrollLeft = link.offsetLeft - (nav.current!.clientWidth - link.offsetWidth) / 2;
    // Back and forward can close the tab that has focus. In a hidden one the browser drops it at the next paint.
    const focused = document.activeElement;
    if (focused?.closest("[hidden]") || (switched && focused === document.body)) link.focus({ preventScroll: true });
  }, [current]);

  return (
    <nav ref={nav} className="settingsTabs" aria-label={name}>
      {tabs.map(({ to, label, changed = false, wrong = false }) => (
        <Button key={to} asChild tone="ghost" iconEnd={(wrong || changed) && <ChangeMark changed={changed} wrong={wrong} />}>
          <Link to={to} aria-current={to === current ? "page" : undefined}>
            {label}
            {(wrong || changed) && <span className="sr-only">{t(wrong ? "setup.invalid" : "settings.server.unsaved")}</span>}
          </Link>
        </Button>
      ))}
    </nav>
  );
}
