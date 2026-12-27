import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import DrawnIcon from "../beyond/icons/DrawnIcon";
import { externalLink } from "../beyond/icons/plain";
import Button from "../beyond/primitives/button";

/** Where a page is, to copy or open. */
export default function PageLink({ path, works = true, hint }: { path: string; works?: boolean; hint?: string }) {
  const { t } = useTranslation();
  const url = `${location.origin}${path}`;
  return (
    <div className="settings__row pageLink">
      <div>
        <span>{t("statusPage.link")}</span>
        <p className="meta selectable">{url}</p>
        {hint && <p className="meta">{hint}</p>}
      </div>
      <div className="pageLink__actions">
        <Button copy={url} successLabel={t("menu.copied")} errorLabel={t("menu.copyFailed")}>
          {t("statusPage.copy")}
        </Button>
        {works ? (
          <Button tone="secondary" icon={<DrawnIcon icon={externalLink} />} asChild>
            <Link to={path}>{t("statusPage.open")}</Link>
          </Button>
        ) : (
          <Button tone="secondary" icon={<DrawnIcon icon={externalLink} dashed />} disabled>
            {t("statusPage.open")}
          </Button>
        )}
      </div>
    </div>
  );
}
