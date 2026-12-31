import { useLayoutEffect, useRef, useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { run } from "../../actions";
import { api, ApiError } from "../../api";
import { isPlayerName } from "../../playerName";
import { accountId, applyEvent, useAccount, useRunning } from "../../store";
import DrawnIcon from "../beyond/icons/DrawnIcon";
import { trash } from "../beyond/icons/plain";
import Button from "../beyond/primitives/button";
import Field from "../beyond/primitives/field";
import Input from "../beyond/primitives/input";
import "./minecraftName.css";

const KEY = "account/minecraftName";

/** False when another account has it. */
async function send(name: string | null) {
  const from = accountId();
  const free = await api.setMinecraftName(name);
  if (free && accountId() === from) applyEvent({ type: "minecraftName", name });
  return free;
}

function Form({ name, onDone }: { name?: string; onDone: () => void }) {
  const { t } = useTranslation();
  const field = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(name ?? "");
  const [error, setError] = useState<string>();
  const busy = useRunning()(KEY) !== undefined;

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    if (busy) return;
    const wrong = (text: string) => {
      setError(text);
      field.current?.focus();
    };
    const wanted = value.trim();
    if (!isPlayerName(wanted)) return wrong(t("maintenance.noName"));
    let problem: string | undefined;
    const work = async () => {
      if (!(await send(wanted))) problem = t("account.playerTaken", { name: wanted });
    };
    const failed = (error: unknown) => {
      const code = error instanceof ApiError ? error.code : undefined;
      if (code === "noSuchPlayer") problem = t("account.playerUnknown", { name: wanted });
      if (code === "mojangDown") problem = t("account.mojangDown");
      return problem ? null : t("account.playerFailed");
    };
    const worked = await run(KEY, "save", work, { done: () => (problem ? undefined : t("account.playerSaved", { name: wanted })), failed });
    if (problem) wrong(problem);
    else if (worked) onDone();
  };

  return (
    <form className="stack minecraftName" onSubmit={(event) => void save(event)} noValidate>
      <Field label={t("account.player")} hint={error ? undefined : t("account.playerHint")} error={error}>
        <Input
          ref={field}
          autoFocus
          value={value}
          readOnly={busy}
          maxLength={16}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => {
            setValue(e.target.value);
            setError(undefined);
          }}
        />
      </Field>
      <div className="minecraftName__actions">
        <Button type="submit" tone="primary" status={busy ? "loading" : "idle"}>
          {t("accounts.save")}
        </Button>
        <Button tone="secondary" disabled={busy} onClick={onDone}>
          {t("power.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Which player an admin is in the game. */
export default function MinecraftName() {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const running = useRunning()(KEY);
  const saved = useAccount()?.minecraftName;
  // A removal shows at once. When it fails the name is back.
  const name = running?.act === "remove" ? undefined : saved;
  const edit = useRef<HTMLButtonElement>(null);

  // The form that had the focus is gone.
  const wasEditing = useRef(false);
  useLayoutEffect(() => {
    if (wasEditing.current && !editing) edit.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const bringBack = (old: string): Promise<boolean> =>
    run(
      KEY,
      "save",
      async () => {
        if (!(await send(old))) throw new Error("Taken");
      },
      { done: t("account.playerSaved", { name: old }), failed: t("account.playerFailed"), again: () => bringBack(old) },
    );
  const remove = (old: string): Promise<boolean> => {
    edit.current?.focus();
    return run(KEY, "remove", () => send(null), { done: t("account.playerRemoved"), failed: t("account.playerRemoveFailed"), undo: () => bringBack(old), again: () => remove(old) });
  };

  if (editing)
    return (
      <div className="settings__block">
        <Form name={saved} onDone={() => setEditing(false)} />
      </div>
    );
  return (
    <div className="settings__row settings__remove">
      <div>
        <div className="settings__name">{t("account.player")}</div>
        <p className={name && "selectable minecraftName__value"}>{name ?? t("account.playerNone")}</p>
        <p className="meta">{t("account.playerHint")}</p>
      </div>
      <div className="minecraftName__actions">
        <Button ref={edit} tone="secondary" disabled={running?.late} focusableWhenDisabled status={running?.act === "save" ? "loading" : "idle"} onClick={() => setEditing(!running)}>
          {t(name ? "account.playerChange" : "account.playerSet")}
        </Button>
        {name && (
          <Button tone="secondary" icon={<DrawnIcon icon={trash} />} disabled={running?.late} focusableWhenDisabled onClick={() => void remove(name)}>
            {t("account.playerRemove")}
          </Button>
        )}
      </div>
    </div>
  );
}
