import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import type { GameSettings, Server } from "../../api";
import { canBeOff, DIFFICULTIES, GAME_MODES, LIMITS, MESSAGE_LENGTH, OFF_FROM, PACK_LENGTH } from "../../api/game";
import { MEDIA_MB } from "../../api/pageLook";
import { drawIcon } from "../../drawIcon";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { imageAdd, server as serverDrawing, trash } from "../beyond/icons/plain";
import Button from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import FileButton from "../beyond/primitives/fileButton";
import Input from "../beyond/primitives/input";
import Select from "../beyond/primitives/select";
import { announce } from "../beyond/state/announce";
import { Fact, NumberField, SwitchField } from "./fields";
import { gameError } from "./gameErrors";
import { timeOf } from "./timeOf";

type Props = {
  /** Its version and state say when PvP, monsters, Nether and command blocks count (`timeOf`). */
  server: Pick<Server, "name" | "online" | "onlineKnown" | "version" | "state">;
  /** The version in the draft, since names and addresses count from the next start. An old one always shows names and writes addresses (`canBeOff`). */
  version: string;
  values: GameSettings;
  /** Numbers say what is wrong themselves, as soon as the field is left. */
  errors?: { [Key in keyof GameSettings]?: string };
  onChange: (patch: Partial<GameSettings>) => void;
  /** Goes up with every Discard. */
  discards?: number;
};
type KeysOf<Value> = { [Key in keyof GameSettings]: GameSettings[Key] extends Value ? Key : never }[keyof GameSettings];

// Minecraft's own colour codes, such as §a. The preview leaves them out.
const plain = (message: string) => message.replace(/§./gu, "");

function MessagePreview({ server, values: { icon, messageTop, messageBottom, maxPlayers } }: Pick<Props, "server" | "values">) {
  const { t } = useTranslation();
  const { name, online, onlineKnown } = server;
  return (
    <figure className="serverEntry">
      <figcaption className="meta">{t("game.preview")}</figcaption>
      <div>
        {icon ? (
          <img className="serverEntry__icon" src={icon} alt={t("game.icon")} />
        ) : (
          <span className="serverEntry__icon">
            <DrawnIcon icon={serverDrawing} label={t("game.iconDefault")} size="2rem" play="off" />
          </span>
        )}
        <div>
          <span className="serverEntry__name">
            <span>{name}</span>
            {onlineKnown && <span className="meta">{`${online.length}/${maxPlayers}`}</span>}
          </span>
          <p>{plain(messageTop)}</p>
          <p>{plain(messageBottom)}</p>
        </div>
      </div>
    </figure>
  );
}

function IconField({ icon, discards, onChange }: { icon: string | null; discards?: number; onChange: (icon: string | null) => void }) {
  const { t } = useTranslation();
  const [error, setError] = useState<string>();
  const [dropped, setDropped] = useState(false);
  const [seen, setSeen] = useState(discards);
  if (seen !== discards) {
    setSeen(discards);
    setError(undefined);
  }

  // A big picture takes a moment: it goes into the page as it is by then, or nowhere once this one is closed, discarded or the icon was removed.
  const latest = useRef(onChange);
  useLayoutEffect(() => {
    latest.current = onChange;
  });
  const turn = useRef(0);
  useEffect(() => () => void turn.current++, [discards]);

  const pick = async ([file]: File[]) => {
    if (!file) return;
    setError(undefined);
    setDropped(false);
    const mine = ++turn.current;
    const tooBig = file.size > MEDIA_MB * 1_000_000;
    try {
      if (tooBig) throw new Error("Too big");
      const drawn = await drawIcon(file);
      if (mine !== turn.current) return setDropped(true);
      latest.current(drawn);
      announce(t("game.iconChosen"));
    } catch (problem) {
      if (mine !== turn.current) return setDropped(true);
      setError(t(tooBig ? "joinPage.tooBig" : "game.iconFailed", { name: file.name, size: MEDIA_MB }));
      throw problem;
    }
  };
  const remove = () => {
    turn.current++;
    setError(undefined);
    onChange(null);
    announce(t("game.iconRemoved"));
  };

  return (
    <Field label={t("game.icon")} hint={t("game.iconHint")} error={error} layout="inline">
      <div className="iconField">
        <FileButton
          accept="image/*"
          enforce={false}
          value={[]}
          showPicked={false}
          icon={<DrawnIcon icon={imageAdd} />}
          noneLabel=""
          chosenLabel={() => ""}
          clearedLabel=""
          successLabel=""
          errorLabel=""
          // No tick for a picture that nobody wants any more.
          status={dropped ? "idle" : undefined}
          onChange={pick}
        >
          {t("game.iconChoose")}
        </FileButton>
        <Button tone="ghost" shape="square" label={t("game.iconRemove")} disabled={!icon} focusableWhenDisabled icon={<DrawnIcon icon={trash} dashed={!icon} />} onClick={remove} />
      </div>
    </Field>
  );
}

export default function GameSection({ server, version, values, errors = {}, onChange, discards }: Props) {
  const { t } = useTranslation();
  const number = (key: Exclude<keyof typeof LIMITS, "sleepPercent">) => (
    <NumberField label={t(`game.${key}`)} hint={t(`game.${key}Hint`)} limits={LIMITS[key]} value={values[key]} error={gameError(t, "game", key, values[key])} onChange={(value) => onChange({ [key]: value })} />
  );
  const toggle = (key: Exclude<KeysOf<boolean>, "hardcore">, hint?: string, disabled?: boolean) => (
    <SwitchField label={t(`game.${key}`)} hint={hint} value={values[key]} disabled={disabled} onChange={(on) => onChange({ [key]: on })} />
  );
  // All four became world rules in the same version, so one answers for all.
  const rulesNow = timeOf("pvp", server, version) === "now";
  const worldRule = (key: "pvp" | "monsters" | "nether" | "commandBlocks", hint?: string) => toggle(key, rulesNow ? [hint, t("game.atOnce")].filter(Boolean).join(" ") : hint);
  // Where the version cannot turn it off, a switch would promise what does not happen.
  const hideable = (key: keyof typeof OFF_FROM) =>
    canBeOff(key, version) ? (
      toggle(key, t(`game.${key}Hint`))
    ) : (
      <Fact label={t(`game.${key}`)} hint={t(`game.${key}Always`, { version: OFF_FROM[key] })}>
        {t("game.alwaysOn")}
      </Fact>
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
        <p className="settings__note">{t(rulesNow ? "game.restartSome" : "game.restart")}</p>
        {number("maxPlayers")}
        {toggle("whitelist", t("game.whitelistHint"))}
        <Fact label={t("game.accounts")} hint={t("game.accountsHint")}>
          {t("game.alwaysOn")}
        </Fact>
        <div className="settings__block">
          {message("messageTop")}
          {message("messageBottom")}
          <IconField icon={values.icon} discards={discards} onChange={(icon) => onChange({ icon })} />
          <MessagePreview server={server} values={values} />
        </div>
        {hideable("showPlayers")}
        <div className="settings__block">
          <Field label={t("game.resourcePack")} hint={t("game.resourcePackHint")} error={errors.resourcePack}>
            <Input value={values.resourcePack} maxLength={PACK_LENGTH} placeholder="https://" inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => onChange({ resourcePack: e.target.value })} />
          </Field>
        </div>
        {toggle("resourcePackRequired", t("game.resourcePackRequiredHint"), !values.resourcePack.trim())}
        {number("idleKick")}
        {hideable("logAddresses")}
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
        {worldRule("pvp")}
        {worldRule("monsters", t("game.monstersHint"))}
        {worldRule("nether", t("game.netherHint"))}
        {worldRule("commandBlocks", t("game.commandBlocksHint"))}
        {number("spawnProtection")}
        {number("worldBorder")}
        <Fact label={t("game.hardcore")} hint={t("game.hardcoreHint")}>
          {t(values.hardcore ? "game.on" : "game.off")}
        </Fact>
        {values.seed && (
          <Fact label={t("game.seed")} hint={t("game.seedHint")}>
            <span className="selectable">{values.seed}</span>
          </Fact>
        )}
      </section>

      <section className="settings" aria-labelledby="settings-performance">
        <h2 id="settings-performance">{t("game.performance")}</h2>
        {number("viewDistance")}
        {number("simulationDistance")}
      </section>
    </>
  );
}
