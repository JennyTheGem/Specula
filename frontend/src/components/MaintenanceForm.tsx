import { useEffect, useState, type MouseEvent, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { attempt } from "../actions";
import { api, type Server } from "../api";
import { MAX_PLAYERS, mayJoin, standardMessage, type Maintenance } from "../maintenance";
import { isPlayerName, MAX_REASON, samePlayer } from "../playerName";
import Alert from "./beyond/primitives/alert";
import Button from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import RadioGroup from "./beyond/primitives/radioGroup";
import Skeleton from "./beyond/primitives/skeleton";
import TagInput from "./beyond/primitives/tagInput";

const SHOWN = 5;

type Props = { server: Server; change: boolean; onBusy: (busy: boolean) => void; onClose: () => void };

/** Who can join, what everyone else reads, and what happens to those who are online. */
export default function MaintenanceForm({ server, change, onBusy, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const { id, name, type, state, online, whitelist, banned } = server;
  const [plan, setPlan] = useState<Maintenance | "failed" | null>(null);
  const [kick, setKick] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    api.maintenance(id).then(
      (found) => current && setPlan(found),
      () => current && setPlan("failed"),
    );
    return () => {
      current = false;
    };
  }, [id]);

  const cancel = (
    <Button tone="secondary" disabled={busy} onClick={onClose}>
      {t("power.cancel")}
    </Button>
  );
  if (!plan) return <Skeleton role="status" aria-hidden={false} aria-label={t("maintenance.loading")} />;
  if (plan === "failed")
    return (
      <div className="stack">
        <Alert tone="danger">{t("login.failed")}</Alert>
        <Dialog.Actions>{cancel}</Dialog.Actions>
      </div>
    );

  const { players, message, operators, language } = plan;
  const list = (names: string[]) => new Intl.ListFormat(i18n.resolvedLanguage).format(names.length > SHOWN + 1 ? [...names.slice(0, SHOWN), t("maintenance.more", { count: names.length - SHOWN })] : names);
  const isBanned = (player: string) => banned.some((ban) => samePlayer(ban.player, player));
  const strangers = state === "online" ? online.map((p) => p.name).filter((player) => !mayJoin(plan, player)) : [];
  const known = [...new Set([...online.map((p) => p.name), ...whitelist])].filter((player) => !operators.some((other) => samePlayer(other, player)) && !isBanned(player));

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // React also tells the settings form around the dialog, that one must not save.
    event.stopPropagation();
    if (busy) return;
    // A name that is no player's is still in the field.
    const wrong = event.currentTarget.querySelector<HTMLElement>("[aria-invalid=true]");
    if (wrong) return wrong.focus();
    setBusy(true);
    onBusy(true);
    const worked = await attempt(() => api.startMaintenance(id, { players, message }, kick && strangers.length > 0), { done: t(change ? "maintenance.changed" : "maintenance.started", { name }), failed: t(change ? "accounts.changeFailed" : "maintenance.startFailed") });
    if (worked) onClose();
    setBusy(false);
    onBusy(false);
  };

  // A typed name turns into a chip once its field loses the focus. In the middle of a press that would move the button away from under it.
  const holdStill = (event: MouseEvent) => {
    if (!(event.target as Element).closest(".beyInput")) event.preventDefault();
  };

  // The chip has to be there before the form is sent.
  const takeName = ({ currentTarget }: MouseEvent<HTMLElement>) => flushSync(() => currentTarget.focus());

  return (
    <form className="stack" onMouseDown={holdStill} onSubmit={(event) => void submit(event)} noValidate>
      <p>{t("maintenance.intro")}</p>
      <Field label={t("maintenance.players")} hint={operators.length ? t("maintenance.operators", { names: list(operators) }) : t("maintenance.noOperators")}>
        <TagInput
          value={players}
          onChange={(next) => setPlan({ ...plan, players: next })}
          max={MAX_PLAYERS}
          suggestions={known}
          reorderable={false}
          placeholder={t("players.addLabel")}
          autoCapitalize="off"
          spellCheck={false}
          validate={(player) => (isBanned(player) ? t("maintenance.isBanned", { name: player }) : isPlayerName(player))}
          invalidTagLabel={() => t("maintenance.noName")}
          duplicateLabel={(player) => t("maintenance.isPicked", { name: player })}
          maxLabel={(count) => t("maintenance.full", { count })}
          countLabel={(count) => t("maintenance.count", { count })}
          addedLabel={(names) => t("maintenance.added", { names: list(names) })}
          removedLabel={(player) => t("maintenance.removed", { name: player })}
          removeLabel={(player) => t("maintenance.remove", { name: player })}
          resultsLabel={(count) => t("maintenance.found", { count })}
        />
      </Field>
      <Field label={t("maintenance.message")} hint={t(type === "Vanilla" ? "maintenance.vanillaHint" : "maintenance.messageHint")}>
        <Input value={message} placeholder={standardMessage(language)} lang={language} maxLength={MAX_REASON} counter autoComplete="off" onChange={(e) => setPlan({ ...plan, message: e.target.value })} remainingLabel={(count) => t("join.remaining", { count })} />
      </Field>
      {strangers.length > 0 && (
        <Field label={t("maintenance.others", { names: list(strangers) })}>
          <RadioGroup
            value={kick ? "kick" : "stay"}
            onValueChange={(choice) => setKick(choice === "kick")}
            options={[
              { value: "stay", label: t("maintenance.stay"), hint: t("maintenance.stayHint") },
              { value: "kick", label: t("maintenance.kick"), hint: t("maintenance.kickHint") },
            ]}
          />
        </Field>
      )}
      <Dialog.Actions>
        {cancel}
        <Button type="submit" tone="primary" status={busy ? "loading" : "idle"} onClick={takeName}>
          {t(change ? "accounts.save" : "maintenance.begin")}
        </Button>
      </Dialog.Actions>
    </form>
  );
}
