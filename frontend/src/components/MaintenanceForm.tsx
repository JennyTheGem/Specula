import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";

import { run } from "../actions";
import { api, type Server } from "../api";
import { guests, MAX_PLAYERS, mayJoin, once, standardMessage, type MaintenancePlan } from "../maintenance";
import { isPlayerName, MAX_REASON, samePlayer } from "../playerName";
import { maintenanceProblem } from "../problem";
import { useAccount, useCan, useStore } from "../store";
import { useLive } from "../useLive";
import Button from "./beyond/primitives/button";
import Dialog from "./beyond/primitives/dialog";
import Field from "./beyond/primitives/field";
import Input from "./beyond/primitives/input";
import RadioGroup from "./beyond/primitives/radioGroup";
import TagInput from "./beyond/primitives/tagInput";
import Failed from "./Failed";
import Loading, { LoadingForm } from "./Loading";

const SHOWN = 5;

type Props = { server: Server; change: boolean; busy: boolean; onClose: () => void };

/** Who can join, what kicked players read, and what happens to those who are online. */
export default function MaintenanceForm({ server, change, busy, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const { id, name, state, online, whitelist, banned } = server;
  const { data, failed, again, trying } = useLive(useCallback(() => api.maintenance(id), [id]), String(useStore((s) => s.settingsChanged)), null);
  const { pathname } = useLocation();
  const own = useAccount()?.minecraftName;
  // Only they have one in their account.
  const overall = useCan()("manage");
  // Only what someone changed.
  const [edited, setEdited] = useState<Partial<MaintenancePlan>>({});
  // Who was picked when the names were changed.
  const [before, setBefore] = useState<string[]>([]);
  const [kick, setKick] = useState(false);
  const form = useRef<HTMLFormElement>(null);

  const cancel = useRef<HTMLButtonElement>(null);
  const ready = Boolean(data);

  // While it loads only Cancel can have the focus, and the button to try again leaves with it.
  useLayoutEffect(() => {
    if (ready && [document.body, cancel.current].includes(document.activeElement as HTMLElement)) form.current?.querySelector("input")?.focus();
  }, [ready]);

  const plan = { players: [], message: "", always: { operators: true, admins: true }, operators: [], admins: [], language: "en" as const, ...data, ...edited };
  // Whoever is gone since then, such as a forgotten player, does not come back with the save.
  if (data && edited.players) plan.players = edited.players.filter((player) => data.players.includes(player) || !before.includes(player));
  const { players, message, always, operators, admins, language } = plan;
  const list = (names: string[]) => new Intl.ListFormat(i18n.resolvedLanguage).format(names.length > SHOWN + 1 ? [...names.slice(0, SHOWN), t("maintenance.more", { count: names.length - SHOWN })] : names);
  const isBanned = (player: string) => banned.some((ban) => samePlayer(ban.player, player));
  const strangers = state === "online" ? online.map((p) => p.name).filter((player) => !mayJoin(plan, banned, player)) : [];
  const invited = guests({ ...plan, players: [] }, banned);
  const among = (names: string[]) => list(names.filter((player) => invited.some((other) => samePlayer(other, player))));
  const known = once([...online.map((p) => p.name), ...whitelist, ...operators, ...admins]).filter((player) => !invited.some((other) => samePlayer(other, player)) && !isBanned(player));

  /** A link leaves the dialog, unless it opens a new tab. */
  const leave = (event: MouseEvent) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    // Already on that page: only the dialog leaves, the focus goes back above these settings.
    if (event.currentTarget.getAttribute("href") === pathname) event.preventDefault();
    onClose();
  };
  const link = (to: string, text: string) => (
    <Button asChild tone="link" className="roomyLink">
      <Link to={to} state={{ toTitle: true }} onClick={leave}>
        {text}
      </Link>
    </Button>
  );
  const toSettings = <span>{link(`/servers/${id}/settings`, t("maintenance.toSettings"))}</span>;
  const [byGame, bySpecula] = [among(operators), among(admins)];
  // Never two links in lines next to each other: the room for a finger of one would cover the other.
  const hint = (
    <span className="maintenanceWho">
      {!always.operators ? <span>{t("maintenance.operatorsOff")}</span> : !operators.length ? <span>{t("maintenance.noOperators")}</span> : byGame && <span>{t("maintenance.operators", { names: byGame })}</span>}
      {!always.operators && always.admins && toSettings}
      {!always.admins ? <span>{t("maintenance.adminsOff")}</span> : !admins.length ? <span>{t("maintenance.noAdmins")}</span> : bySpecula && <span>{t("maintenance.admins", { names: bySpecula })}</span>}
      {!always.admins && toSettings}
      {always.admins && overall && !own && (
        <span>
          {t("maintenance.ownName")} {link("/account", t("maintenance.toAccount"))}
        </span>
      )}
      {invited.length === 0 && <span>{t("maintenance.nobody")}</span>}
    </span>
  );

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    // React also tells the settings form around the dialog, that one must not save.
    event.stopPropagation();
    if (busy || !data) return;
    // A name that is no player's is still in the field.
    const wrong = event.currentTarget.querySelector<HTMLElement>("[aria-invalid=true]");
    if (wrong) return wrong.focus();
    const worked = await run(`${id}/maintenance`, change ? "change" : "start", () => api.startMaintenance(id, { players, message }, kick && strangers.length > 0), { done: t(change ? "maintenance.changed" : "maintenance.started", { name }), failed: maintenanceProblem(t(change ? "maintenance.changeFailed" : "maintenance.startFailed"), name) });
    if (worked) onClose();
  };

  // A typed name turns into a chip once its field loses the focus. In the middle of a press that would move the button away from under it.
  const holdStill = (event: MouseEvent) => {
    if (!(event.target as Element).closest(".beyInput")) event.preventDefault();
  };

  // The chip has to be there before the form is sent.
  const takeName = ({ currentTarget }: MouseEvent<HTMLElement>) => flushSync(() => currentTarget.focus());

  return (
    <form ref={form} className="stack" onMouseDown={holdStill} onSubmit={(event) => void submit(event)} noValidate>
      <p>{t("maintenance.intro")}</p>
      {data ? (
        <>
          <Field label={t("maintenance.players")} hint={hint}>
            <TagInput
              value={players}
              onChange={(next) => {
                setEdited({ ...edited, players: next });
                setBefore(data.players);
              }}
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
          <Field label={t("maintenance.message")} hint={t("maintenance.messageHint")}>
            <Input value={message} placeholder={standardMessage(language)} lang={language} maxLength={MAX_REASON} counter autoComplete="off" onChange={(e) => setEdited({ ...edited, message: e.target.value })} remainingLabel={(count) => t("join.remaining", { count })} />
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
        </>
      ) : failed ? (
        <Failed again={again} trying={trying} />
      ) : (
        <Loading label={t("maintenance.loading")}>
          <LoadingForm count={2} button={false} />
        </Loading>
      )}
      <Dialog.Actions>
        <Button ref={cancel} tone="secondary" disabled={busy} onClick={onClose}>
          {t("power.cancel")}
        </Button>
        <Button type="submit" tone="primary" status={busy ? "loading" : "idle"} disabled={!data} focusableWhenDisabled onClick={takeName}>
          {t(change ? "accounts.save" : "maintenance.begin")}
        </Button>
      </Dialog.Actions>
    </form>
  );
}
