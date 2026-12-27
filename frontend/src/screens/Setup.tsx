import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { isPassword, isUserName } from "../access";
import { api, type SetupAccess, type SetupInfo } from "../api";
import Alert from "../components/beyond/primitives/alert";
import Field from "../components/beyond/primitives/field";
import Input from "../components/beyond/primitives/input";
import PasswordInput from "../components/beyond/primitives/passwordInput";
import RadioGroup from "../components/beyond/primitives/radioGroup";
import { Wizard } from "../components/beyond/primitives/stepper";
import CopyText from "../components/beyond/text/copyText";
import Gate from "../components/Gate";
import NewPassword from "../components/NewPassword";
import ServerFields from "../components/ServerFields";
import SetupCode from "../components/SetupCode";
import { firstValues } from "../newServer";
import { setSession } from "../store";
import { useTitle } from "../useTitle";

const TOKEN = /^[\w-]+\.[\w-]+\.[\w-]+$/;
type Access = "own" | "caddy" | "later";

function Steps({ info }: { info: SetupInfo }) {
  const { t } = useTranslation();
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [server, setServer] = useState(() => firstValues(info, "Survival"));
  const [access, setAccess] = useState<Access>("own");
  // Steps whose errors show, once Next was pressed on them.
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const check = (step: string, ok: boolean) => () => {
    setChecked((now) => ({ ...now, [step]: true }));
    return ok || t("setup.fix");
  };

  const userOk = isUserName(user);
  const passwordOk = isPassword(password);
  const tokenOk = TOKEN.test(token.trim());
  const serverOk = server.name.trim() !== "";

  return (
    <Wizard
      onFinish={async ({ skipped }) => {
        const session = await api.finishSetup({
          user: user.trim(),
          password,
          discordToken: skipped.includes("discord") ? "" : token.trim(),
          server: { ...server, name: server.name.trim() },
        });
        setSession(session);
      }}
      backLabel={t("setup.back")}
      nextLabel={t("setup.next")}
      skipLabel={t("setup.skip")}
      skippedLabel={t("setup.skipped")}
      finishLabel={t("setup.finish")}
      invalidLabel={t("setup.fix")}
      successLabel={t("setup.success")}
      errorLabel={t("setup.failed")}
      stepsLabel={t("setup.steps")}
      completeLabel={t("setup.done")}
      stepInvalidLabel={t("setup.invalid")}
      positionLabel={(step, total) => t("setup.position", { step, total })}
      steps={[
        {
          id: "account",
          title: t("setup.account"),
          validate: check("account", userOk && passwordOk),
          content: (
            <div className="stack">
              <p>{t("setup.accountHint")}</p>
              <Field label={t("login.name")} error={checked.account && !userOk ? t("setup.nameError") : undefined}>
                <Input value={user} onChange={(e) => setUser(e.target.value)} maxLength={32} autoComplete="username" autoCapitalize="off" spellCheck={false} />
              </Field>
              <NewPassword value={password} onChange={setPassword} label={t("login.password")} hint={t("setup.passwordHint")} error={checked.account && !passwordOk ? t("setup.passwordError") : undefined} />
            </div>
          ),
        },
        {
          id: "discord",
          title: t("setup.discord"),
          detail: t("setup.optional"),
          optional: true,
          validate: check("discord", tokenOk),
          content: (
            <div className="stack">
              <p>{t("setup.discordHint")}</p>
              <div>
                <p>{t("setup.permissions")}</p>
                <ul className="plainList">
                  <li>{t("setup.manageChannels")}</li>
                  <li>{t("setup.sendMessages")}</li>
                </ul>
              </div>
              <Field label={t("setup.token")} hint={t("setup.tokenHint")} error={checked.discord && !tokenOk ? t(token.trim() ? "setup.tokenError" : "setup.tokenMissing") : undefined}>
                <PasswordInput value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" showLabel={t("setup.tokenShow")} capsLockLabel="" />
              </Field>
            </div>
          ),
        },
        {
          id: "server",
          title: t("setup.server"),
          validate: check("server", serverOk),
          content: (
            <div className="stack">
              <p>{t("setup.serverHint")}</p>
              <ServerFields host={info} value={server} onChange={setServer} nameError={checked.server && !serverOk ? t("setup.serverNameError") : undefined} />
            </div>
          ),
        },
        {
          id: "access",
          title: t("setup.access"),
          content: (
            <div className="stack">
              <Field label={t("setup.accessHint")}>
                <RadioGroup
                  value={access}
                  onValueChange={(value) => setAccess(value as Access)}
                  options={(["own", "caddy", "later"] as const).map((value) => ({ value, label: t(`setup.${value}`), hint: t(`setup.${value}Hint`) }))}
                />
              </Field>
              {access === "own" && (
                <p>
                  {t("setup.ownDo")} <CopyText value="127.0.0.1:8080" copyLabel={t("overview.copyAddress")} successLabel={t("setup.copied")} errorLabel={t("players.failed")} />
                </p>
              )}
              {access === "caddy" && (
                <div>
                  <p>{t("setup.caddyDo")}</p>
                  <ul className="plainList">
                    {["COMPOSE_PROFILES=proxy", "DOMAIN=specula.example.org"].map((entry) => (
                      <li key={entry}>
                        <CopyText value={entry} copyLabel={t("overview.copyAddress")} successLabel={t("setup.copied")} errorLabel={t("players.failed")} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {access === "later" && <Alert tone="warning">{t("setup.laterDo")}</Alert>}
            </div>
          ),
        },
      ]}
    />
  );
}

export default function Setup() {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const [access, setAccess] = useState<SetupAccess | null>(null);
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [failed, setFailed] = useState(false);
  useTitle(t("setup.title"));

  useEffect(() => {
    const load = async () => {
      const found = await api.setupAccess();
      if (found.accepted) setInfo(await api.setupInfo());
      else setAccess(found);
    };
    load().catch(() => setFailed(true));
  }, []);

  const enter = async () => {
    setInfo(await api.setupInfo());
    heading.current?.focus();
  };

  return (
    <Gate wide={info !== null}>
      <h1 ref={heading} tabIndex={-1}>{t("setup.title")}</h1>
      {failed && <Alert tone="danger">{t("login.failed")}</Alert>}
      {info ? <Steps info={info} /> : access && <SetupCode waitFor={access.waitFor} onAccepted={enter} />}
    </Gate>
  );
}
