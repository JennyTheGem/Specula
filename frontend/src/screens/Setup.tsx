import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { isPassword, isUserName } from "../access";
import { api, ApiError, type NewServer, type SetupAccess, type SetupInfo } from "../api";
import { isBotToken } from "../api/discord";
import Alert from "../components/beyond/primitives/alert";
import Button from "../components/beyond/primitives/button";
import Checkbox from "../components/beyond/primitives/checkbox";
import Field from "../components/beyond/primitives/field";
import Input from "../components/beyond/primitives/input";
import RadioGroup from "../components/beyond/primitives/radioGroup";
import { Wizard } from "../components/beyond/primitives/stepper";
import CopyText from "../components/beyond/text/copyText";
import BotPermissions from "../components/discord/BotPermissions";
import { PortalLink, PrivateSteps } from "../components/discord/Portal";
import TokenField from "../components/discord/TokenField";
import Failed from "../components/Failed";
import Gate from "../components/Gate";
import Loading, { LoadingForm } from "../components/Loading";
import NewPassword from "../components/NewPassword";
import ServerFields from "../components/ServerFields";
import SetupCode from "../components/SetupCode";
import UnencryptedNote from "../components/UnencryptedNote";
import { firstValues } from "../newServer";
import { problemText } from "../problem";
import { nameProblem } from "../serverRules";
import { setSession } from "../store";
import { useLive } from "../useLive";
import { useTitle } from "../useTitle";

type Access = "own" | "caddy" | "later";
/** What was typed. It stays when the setup goes back to the code. */
type Typed = { user: string; password: string; token: string; server?: NewServer; eula: boolean; access: Access };
const NOTHING: Typed = { user: "", password: "", token: "", eula: false, access: "own" };

const EULA = "https://aka.ms/MinecraftEULA";

function Copy({ value }: { value: string }) {
  const { t } = useTranslation();
  return <CopyText value={value} copyLabel={t("overview.copyAddress")} successLabel={t("setup.copied")} errorLabel={t("menu.copyFailed")} />;
}

type StepsProps = { info: SetupInfo; typed: Typed; onType: (patch: Partial<Typed>) => void; /** Whether the code does not count any more. Then this leaves. */ onForbidden: () => Promise<boolean> };

function Steps({ info, typed, onType, onForbidden }: StepsProps) {
  const { t } = useTranslation();
  const { user, password, token, eula, access } = typed;
  const server = typed.server ?? firstValues(info, "Survival");
  const eulaBox = useRef<HTMLButtonElement>(null);
  const account = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState<string>();
  /** The account that the backend did not take. Goes up with each one: the steps start over, at the account. */
  const [refused, setRefused] = useState<{ round: number; user: string; password: string; text: string } | null>(null);
  const round = refused?.round ?? 0;
  useLayoutEffect(() => {
    if (round) account.current?.querySelector<HTMLElement>("[name=new-password]")?.focus();
  }, [round]);
  // Steps whose errors show, once Next was pressed on them.
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const check = (step: string, ok: boolean) => () => {
    setChecked((now) => ({ ...now, [step]: true }));
    return ok || t("setup.fix");
  };

  const userOk = isUserName(user.trim());
  const passwordOk = isPassword(password, user.trim());
  const tokenOk = isBotToken(token.trim());
  const serverOk = nameProblem(server.name, []) === undefined;
  const refusal = refused?.user === user.trim() && refused.password === password ? refused.text : undefined;

  const send = async (skipped: string[]) => {
    setFailed(undefined);
    try {
      const values = { user: user.trim(), password, discordToken: skipped.includes("discord") ? "" : token.trim(), eula, server: { ...server, name: server.name.trim() } };
      setSession(await api.finishSetup(values));
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      if (code === "tooCommon" || code === "invalid") setRefused({ round: round + 1, user: user.trim(), password, text: t(code === "invalid" ? "setup.refused" : "setup.passwordCommon") });
      else if (code !== "forbidden" || !(await onForbidden())) setFailed(problemText(error, t("setup.failed")));
      throw error;
    }
  };

  return (
    <Wizard
      key={round}
      onFinish={({ skipped }) => send(skipped)}
      backLabel={t("setup.back")}
      nextLabel={t("setup.next")}
      skipLabel={t("setup.skip")}
      skippedLabel={t("setup.skipped")}
      finishLabel={t("setup.finish")}
      invalidLabel={t("setup.fix")}
      successLabel={t("setup.success")}
      errorLabel=""
      stepsLabel={t("setup.steps")}
      completeLabel={t("setup.done")}
      stepInvalidLabel={t("setup.invalid")}
      positionLabel={(step, total) => t("setup.position", { step, total })}
      steps={[
        {
          id: "account",
          title: t("setup.account"),
          validate: check("account", userOk && passwordOk && !refusal),
          content: (
            <div ref={account} className="stack">
              <p>{t("setup.accountHint")}</p>
              <UnencryptedNote fix />
              <Field label={t("login.name")} error={checked.account && !userOk ? t("setup.nameError") : undefined}>
                <Input value={user} onChange={(e) => onType({ user: e.target.value })} maxLength={32} autoComplete="username" autoCapitalize="off" spellCheck={false} />
              </Field>
              <NewPassword value={password} onChange={(password) => onType({ password })} label={t("login.password")} hint={t("setup.passwordHint")} error={checked.account && !passwordOk ? t("setup.passwordError") : refusal} />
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
              <BotPermissions />
              <div>
                <p>
                  {t("setup.keepPrivate")} <PortalLink />
                </p>
                <ol className="plainList">
                  <PrivateSteps />
                </ol>
              </div>
              <TokenField value={token} onChange={(token) => onType({ token })} checked={Boolean(checked.discord)} missing={t("setup.tokenMissing")} hint={t("setup.tokenHint")} />
              <p>{t("setup.discordLater")}</p>
            </div>
          ),
        },
        {
          id: "server",
          title: t("setup.server"),
          validate: () => {
            if (serverOk && !eula) eulaBox.current?.focus();
            return check("server", serverOk && eula)();
          },
          content: (
            <div className="stack">
              <p>{t("setup.serverHint")}</p>
              <ServerFields host={info} value={server} onChange={(server) => onType({ server })} nameError={checked.server && !serverOk ? t("setup.serverNameError") : undefined} />
              <Field
                label={t("setup.eula")}
                hint={
                  <Button tone="link" size="sm" className="roomyLink" href={EULA} external newTabLabel={t("statusPage.newTab")}>
                    {t("setup.eulaRead")}
                  </Button>
                }
                error={checked.server && !eula ? t("setup.eulaError") : undefined}
              >
                <Checkbox ref={eulaBox} checked={eula} onCheckedChange={(eula) => onType({ eula })}>
                  {t("setup.eulaAccept")}
                </Checkbox>
              </Field>
            </div>
          ),
        },
        {
          id: "access",
          title: t("setup.access"),
          content: (
            <div className="stack">
              {failed && <Alert tone="danger">{failed}</Alert>}
              <Field label={t("setup.accessHint")}>
                <RadioGroup
                  value={access}
                  onValueChange={(value) => onType({ access: value as Access })}
                  options={(["own", "caddy", "later"] as const).map((value) => ({ value, label: t(`setup.${value}`), hint: t(`setup.${value}Hint`) }))}
                />
              </Field>
              {access === "own" && (
                <>
                  <p>
                    {t("setup.ownDo")} <Copy value="127.0.0.1:8080" />
                  </p>
                  <p>
                    {t("setup.ownEnv")} <Copy value="PUBLIC_URL=https://specula.example.org" />
                  </p>
                </>
              )}
              {access === "caddy" && (
                <div>
                  <p>{t("setup.caddyDo")}</p>
                  <ul className="plainList">
                    {["COMPOSE_PROFILES=proxy", "DOMAIN=specula.example.org"].map((entry) => (
                      <li key={entry}>
                        <Copy value={entry} />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {access === "later" && (
                <>
                  <p>
                    {t("setup.laterDo")} <Copy value="ssh -L 8080:127.0.0.1:8080 specula.example.org" />
                  </p>
                  <p>
                    {t("setup.laterOpen")} <Copy value="http://localhost:8080" />
                  </p>
                </>
              )}
            </div>
          ),
        },
      ]}
    />
  );
}

/** What the page stands on: the code is asked for, or the setup is open. */
type Found = { info: SetupInfo; access?: undefined } | { access: SetupAccess; /** The code was right before. */ over?: boolean; info?: undefined };

async function load(): Promise<Found> {
  try {
    const access = await api.setupAccess();
    return access.accepted ? { info: await api.setupInfo() } : { access };
  } catch (error) {
    // Set up somewhere else meanwhile: then there is nothing left to load.
    const session = await api.session().catch(() => null);
    if (session && session.status !== "setup") setSession(session);
    throw error;
  }
}

export default function Setup() {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const { data, failed, again, trying, put } = useLive(load, undefined, null);
  const info = data?.info;
  const [typed, setTyped] = useState(NOTHING);
  useTitle(t("setup.title"));

  const enter = async () => {
    put({ info: await api.setupInfo() });
    heading.current?.focus();
  };

  /** Someone else was faster, or the code does not count any more. */
  const lookAgain = async () => {
    const found = await load().catch(() => null);
    if (!found?.access) return false;
    put({ ...found, over: true });
    return true;
  };

  return (
    <Gate wide={info !== undefined}>
      <h1 ref={heading} tabIndex={-1}>{t("setup.title")}</h1>
      {failed && <Failed again={again} trying={trying} />}
      {!data && !failed && (
        <Loading label={t("load.start")}>
          <LoadingForm count={1} />
        </Loading>
      )}
      {info ? (
        <Steps info={info} typed={typed} onType={(patch) => setTyped((now) => ({ ...now, ...patch }))} onForbidden={lookAgain} />
      ) : (
        data?.access && <SetupCode waitFor={data.access.waitFor} over={data.over} onAccepted={enter} />
      )}
    </Gate>
  );
}
