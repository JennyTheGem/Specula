import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, type SetupInfo, type SetupServer } from "../api";
import Alert from "../components/beyond/primitives/alert";
import Field from "../components/beyond/primitives/field";
import Input from "../components/beyond/primitives/input";
import PasswordInput from "../components/beyond/primitives/passwordInput";
import RadioGroup from "../components/beyond/primitives/radioGroup";
import Select from "../components/beyond/primitives/select";
import Slider from "../components/beyond/primitives/slider";
import { Wizard } from "../components/beyond/primitives/stepper";
import CopyText from "../components/beyond/text/copyText";
import Gate from "../components/Gate";
import { setSession } from "../store";
import { useTitle } from "../useTitle";

const TOKEN = /^[\w-]+\.[\w-]+\.[\w-]+$/;
type Access = "own" | "caddy" | "later";

function Steps({ info }: { info: SetupInfo }) {
  const { t } = useTranslation();
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [servers, setServers] = useState<SetupServer[]>(info.servers);
  const [access, setAccess] = useState<Access>("own");
  // Steps whose errors show, once Next was pressed on them.
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const edit = (id: string, patch: Partial<SetupServer>) => setServers((all) => all.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const check = (step: string, ok: boolean) => () => {
    setChecked((now) => ({ ...now, [step]: true }));
    return ok || t("setup.fix");
  };

  const userOk = user.trim().length >= 3;
  const passwordOk = password.length >= 10;
  const tokenOk = TOKEN.test(token.trim());
  const planned = servers.reduce((sum, s) => sum + s.memory, 0);

  return (
    <Wizard
      onFinish={async ({ skipped }) => {
        const signedIn = await api.finishSetup({
          user: user.trim(),
          password,
          discordToken: skipped.includes("discord") ? "" : token.trim(),
          servers: servers.map((s) => ({ ...s, name: s.name.trim() })),
        });
        setSession({ status: "signedIn", user: signedIn });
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
              <Field label={t("login.password")} hint={checked.account && !passwordOk ? undefined : t("setup.passwordHint")} error={checked.account && !passwordOk ? t("setup.passwordError") : undefined}>
                <PasswordInput
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  strength
                  strengthName={t("setup.strength")}
                  strengthLabels={[t("setup.weak"), t("setup.fair"), t("setup.good"), t("setup.strong")]}
                  showLabel={t("login.show")}
                  capsLockLabel={t("login.caps")}
                />
              </Field>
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
          id: "servers",
          title: t("setup.servers"),
          validate: check(
            "servers",
            servers.every((s) => s.name.trim()),
          ),
          content: (
            <div className="stack">
              <p>{t("setup.serversHint")}</p>
              {servers.map((server) => (
                <fieldset key={server.id} className="setupServer pair">
                  <legend>{server.id}</legend>
                  <Field label={t("setup.serverName")} error={checked.servers && !server.name.trim() ? t("setup.serverNameError") : undefined}>
                    <Input value={server.name} maxLength={32} onChange={(e) => edit(server.id, { name: e.target.value })} />
                  </Field>
                  <Field label={t("setup.version")}>
                    <Select value={server.version} options={info.versions.map((version) => ({ value: version, label: version }))} onValueChange={(version) => edit(server.id, { version })} />
                  </Field>
                  <Field label={t("setup.memory")} className="setupServer__memory">
                    <Slider value={server.memory} min={1} max={info.hostMemory} step={1} variant="classic" tone="accent" format={(value) => t("setup.gb", { value })} onValueChange={(memory) => edit(server.id, { memory })} />
                  </Field>
                </fieldset>
              ))}
              <p>{t("setup.total", { used: planned, total: info.hostMemory })}</p>
              <Alert tone="warning" open={planned > info.hostMemory}>
                {t("setup.tooMuch")}
              </Alert>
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
  const [info, setInfo] = useState<SetupInfo | null>(null);
  const [failed, setFailed] = useState(false);
  useTitle(t("setup.title"));

  useEffect(() => {
    api.setupInfo().then(setInfo, () => setFailed(true));
  }, []);

  return (
    <Gate wide>
      <h1>{t("setup.title")}</h1>
      {failed && <Alert tone="danger">{t("login.failed")}</Alert>}
      {info && <Steps info={info} />}
    </Gate>
  );
}
