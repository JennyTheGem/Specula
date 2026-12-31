import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { DEFAULT_PAGE_LOOK } from "../api/pageLook";
import { useTitle } from "../useTitle";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { linkOff } from "./beyond/icons/plain";
import Button from "./beyond/primitives/button";
import Outcome from "./Outcome";
import PublicPage from "./PublicPage";

/** The same for a page that is off and for a server that is not there. signIn: people with an account may see more. */
export default function NoPage({ signIn }: { signIn?: boolean }) {
  const { t } = useTranslation();
  useTitle(t("statusPage.missing"));
  return (
    <PublicPage look={DEFAULT_PAGE_LOOK}>
      <Outcome icon={<DrawnIcon icon={linkOff} dashed />} title={t("statusPage.missing")}>
        <p>{t("statusPage.missingHint")}</p>
      </Outcome>
      {signIn && (
        <div className="stack">
          <p>{t("mapPage.signInHint")}</p>
          <Button tone="secondary" asChild>
            <Link to="/login">{t("login.submit")}</Link>
          </Button>
        </div>
      )}
    </PublicPage>
  );
}
