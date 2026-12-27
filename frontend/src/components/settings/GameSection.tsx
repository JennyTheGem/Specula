import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { GameSettings, Server } from "../../api";
import { DIFFICULTIES, GAME_MODES, LIMITS, MESSAGE_LENGTH, PACK_LENGTH } from "../../api/game";
import Field from "../beyond/primitives/field";
import Input from "../beyond/primitives/input";
import Select from "../beyond/primitives/select";
import ServerTile from "../ServerTile";
import { NumberField, SwitchField } from "./fields";
import { gameError } from "./gameErrors";

type Props = {
  server: Pick<Server, "name" | "accent" | "online">;
  values: GameSettings;
  /** Numbers say what is wrong themselves, as soon as the field is left. */
  errors?: { [Key in keyof GameSettings]?: string };
  onChange: (patch: Partial<GameSettings>) => void;
};
type KeysOf<Value> = { [Key in keyof GameSettings]: GameSettings[Key] extends Value ? Key : never }[keyof GameSettings];

function Fact({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <dl className="settings__row settings__fact">
      <dt>
        {label}
        <p>{hint}</p>
      </dt>
      <dd>{children}</dd>
    </dl>
  );
}

// Minecraft's own colour codes, such as §a. The preview leaves them out.
const plain = (message: string) => message.replace(/§./gu, "");

function MessagePreview({ server, values: { messageTop, messageBottom, maxPlayers } }: Pick<Props, "server" | "values">) {
  const { t } = useTranslation();
  const { name, online } = server;
  return (
    <figure className="serverEntry">
      <figcaption className="meta">{t("game.preview")}</figcaption>
      <div>
        <ServerTile server={server} />
        <div>
          <span className="serverEntry__name">
            <span>{name}</span>
            <span className="meta">{`${online.length}/${maxPlayers}`}</span>
          </span>
          <p>{plain(messageTop)}</p>
          <p>{plain(messageBottom)}</p>
        </div>
      </div>
    </figure>
  );
}

export default function GameSection({ server, values, errors = {}, onChange }: Props) {
  const { t } = useTranslation();
  const number = (key: Exclude<keyof typeof LIMITS, "sleepPercent">) => (
    <NumberField label={t(`game.${key}`)} hint={t(`game.${key}Hint`)} limits={LIMITS[key]} value={values[key]} error={gameError(t, "game", key, values[key])} onChange={(value) => onChange({ [key]: value })} />
  );
  const toggle = (key: Exclude<KeysOf<boolean>, "hardcore">, hint?: string, disabled?: boolean) => (
    <SwitchField label={t(`game.${key}`)} hint={hint} value={values[key]} disabled={disabled} onChange={(on) => onChange({ [key]: on })} />
  );
  const message = (key: "messageTop" | "messageBottom") => (
    <Field label={t(`game.${key}`)} error={errors[key]}>
      <Input value={values[key]} maxLength={MESSAGE_LENGTH} autoComplete="off" onChange={(e) => onChange({ [key]: e.target.value })} />
    </Field>
  );

  return (
    <>
      <section className="settings" aria-labelledby="settings-join">
        <h2 id="settings-join">{t("game.join")}</h2>
        <p className="settings__note">{t("game.restart")}</p>
        {number("maxPlayers")}
        {toggle("whitelist", t("game.whitelistHint"))}
        <Fact label={t("game.accounts")} hint={t("game.accountsHint")}>
          {t("game.alwaysOn")}
        </Fact>
        <div className="settings__block">
          {message("messageTop")}
          {message("messageBottom")}
          <MessagePreview server={server} values={values} />
        </div>
        <div className="settings__block">
          <Field label={t("game.resourcePack")} hint={t("game.resourcePackHint")} error={errors.resourcePack}>
            <Input value={values.resourcePack} maxLength={PACK_LENGTH} placeholder="https://" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => onChange({ resourcePack: e.target.value })} />
          </Field>
        </div>
        {toggle("resourcePackRequired", t("game.resourcePackRequiredHint"), !values.resourcePack.trim())}
        {number("idleKick")}
      </section>

      <section className="settings" aria-labelledby="settings-world">
        <h2 id="settings-world">{t("game.world")}</h2>
        <Field label={t("game.difficulty")} hint={values.hardcore && t("game.difficultyFixed")} layout="inline">
          <Select value={values.hardcore ? "hard" : values.difficulty} disabled={values.hardcore} options={DIFFICULTIES.map((value) => ({ value, label: t(`game.difficulties.${value}`) }))} onValueChange={(value) => onChange({ difficulty: value as GameSettings["difficulty"] })} />
        </Field>
        <Field label={t("game.gameMode")} hint={t("game.gameModeHint")} layout="inline">
          <Select value={values.gameMode} options={GAME_MODES.map((value) => ({ value, label: t(`game.gameModes.${value}`) }))} onValueChange={(value) => onChange({ gameMode: value as GameSettings["gameMode"] })} />
        </Field>
        {toggle("forceGameMode", t("game.forceGameModeHint"))}
        {toggle("pvp")}
        {toggle("monsters", t("game.monstersHint"))}
        {toggle("nether", t("game.netherHint"))}
        {number("spawnProtection")}
        {number("worldBorder")}
        <Fact label={t("game.hardcore")} hint={t("game.hardcoreHint")}>
          {t(values.hardcore ? "game.on" : "game.off")}
        </Fact>
        <Fact label={t("game.seed")} hint={t("game.seedHint")}>
          <span className="selectable">{values.seed}</span>
        </Fact>
      </section>

      <section className="settings" aria-labelledby="settings-performance">
        <h2 id="settings-performance">{t("game.performance")}</h2>
        {number("viewDistance")}
        {number("simulationDistance")}
      </section>
    </>
  );
}
