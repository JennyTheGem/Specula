import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { attempt } from "../actions";
import { ChangePasswordForm } from "../components/account/ChangePassword";
import Button from "../components/beyond/primitives/button";
import { announce } from "../components/beyond/state/announce";
import Gate from "../components/Gate";
import { readAgain, signOut, useAccount } from "../store";
import { useLive } from "../useLive";
import { useTitle } from "../useTitle";

/** In place of the whole app while someone else knows the password. Once it is the person's own, the routes in App.tsx lead on. */
export default function OwnPassword() {
  const { t } = useTranslation();
  const name = useAccount()?.name;
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  useTitle(t("ownPassword.title"));
  // No live data here to tell what happens elsewhere.
  useLive(readAgain);

  // Focus is in the first field, so nobody would hear why.
  useEffect(() => announce(t("ownPassword.why")), [t]);

  const leave = async () => {
    setLeaving(true);
    await attempt(signOut);
    setLeaving(false);
  };

  return (
    <Gate>
      <div className="joinHead">
        <h1>{t("ownPassword.title")}</h1>
        <p>{t("ownPassword.why")}</p>
      </div>
      <ChangePasswordForm busy={saving || leaving} onBusy={setSaving} currentHint={t("ownPassword.currentHint")}>
        {(waiting) => (
          <Button type="submit" tone="solid" size="lg" fullWidth disabled={leaving || waiting} focusableWhenDisabled status={saving ? "loading" : "idle"}>
            {t("account.change")}
          </Button>
        )}
      </ChangePasswordForm>
      <div className="signedInAs meta">
        <span>{t("ownPassword.signedInAs", { name })}</span>
        <Button tone="ghost" size="sm" disabled={saving} status={leaving ? "loading" : "idle"} onClick={() => void leave()}>
          {t("nav.signOut")}
        </Button>
      </div>
    </Gate>
  );
}
