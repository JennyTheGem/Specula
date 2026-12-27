import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { attempt, attemptInRow, copy } from "../actions";
import { api, type JoinRequest, type Server } from "../api";
import { spanText } from "../banTime";
import { MAX_REASON, playerPath, samePlayer } from "../playerName";
import { useCan, useServer } from "../store";
import { askBan } from "../sure";
import type { IconDrawing } from "./beyond/icons/drawing";
import DrawnIcon from "./beyond/icons/DrawnIcon";
import { block, check, close, copy as copyIcon, undo, user, userAdd, userRemove } from "./beyond/icons/plain";
import { prompt } from "./beyond/primitives/dialog";
import type { MenuEntry } from "./beyond/primitives/dropdownMenu";
import { toast } from "./beyond/primitives/toast";

/** off: not possible right now. */
type Act = { id: string; label: string; icon: IconDrawing; off?: boolean; danger?: boolean; run: (from: Element) => void };

const entry = ({ id, label, icon, off, danger, run }: Act, row: Element): MenuEntry => ({
  id,
  label,
  icon: <DrawnIcon icon={icon} dashed={off} />,
  disabled: off,
  tone: danger ? "danger" : undefined,
  onSelect: () => run(row),
});

function useOpenEntry(serverId: string) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (name: string): MenuEntry => ({ id: "open", label: t("menu.openPlayer"), icon: <DrawnIcon icon={user} />, onSelect: () => void navigate(playerPath(serverId, name), { state: { toTitle: true } }) });
}

/** What can be done with a player. Every list opens the same menu, the player's page has the same as buttons. */
export function usePlayer({ id, state, online, whitelist, banned, discordNames, maintenance }: Server) {
  const { t, i18n } = useTranslation();
  const allowed = useCan(id)("players");
  const open = useOpenEntry(id);

  const kick = async (from: Element, name: string) => {
    const reason = await prompt({
      title: t("players.kickTitle", { name }),
      description: t(maintenance ? "maintenance.kickOne" : "players.kickHint"),
      label: t("players.reason"),
      submitLabel: t("players.kick"),
      cancelLabel: t("power.cancel"),
      required: false,
      inputProps: { maxLength: MAX_REASON },
    });
    if (reason !== null) await attemptInRow(from, () => api.kick(id, name, reason.trim()), { done: t("players.kicked", { name }) });
  };

  const ban = async (from: Element, name: string) => {
    const answer = await askBan({ name });
    if (!answer) return;
    const { reason, lasts } = answer;
    const done = lasts === null ? t("players.bannedDone", { name }) : t("bans.done", { name, time: spanText(lasts, i18n.resolvedLanguage) });
    await attemptInRow(from, () => api.ban(id, name, reason.trim(), lasts), { done });
  };

  const unban = (from: Element, name: string) => attemptInRow(from, () => api.unban(id, name), { done: t("players.unbanned", { name }) });

  const remove = async (from: Element, name: string) => {
    if (!(await attemptInRow(from, () => api.disallow(id, name)))) return;
    toast.success(t("players.removed", { name }), { actionLabel: t("players.undo"), action: () => void attempt(() => api.allow(id, name)) });
  };

  // Unknown for a player who was added by hand.
  const discordOf = (name: string) => discordNames.find((d) => samePlayer(d.player, name))?.discord;

  /** Whitelist, kick, ban, always in this order. */
  const acts = (name: string): [Act, Act, Act] => {
    const out = banned.some((ban) => samePlayer(ban.player, name));
    return [
      whitelist.some((other) => samePlayer(other, name))
        ? { id: "remove", label: t("menu.disallow"), icon: close, run: (from) => void remove(from, name) }
        : { id: "allow", label: t("menu.allow"), icon: userAdd, off: out, run: () => void attempt(() => api.allow(id, name), { done: t("players.added", { name }) }) },
      { id: "kick", label: t("players.kick"), icon: userRemove, off: state !== "online" || !online.some((p) => samePlayer(p.name, name)), run: (from) => void kick(from, name) },
      out ? { id: "unban", label: t("players.unban"), icon: undo, run: (from) => void unban(from, name) } : { id: "ban", label: t("players.ban"), icon: block, danger: true, run: (from) => void ban(from, name) },
    ];
  };

  const menu = (name: string) => (row: Element): MenuEntry[] => {
    const discord = discordOf(name);
    const [list, ...out] = acts(name);
    return [
      open(name),
      { id: "copy", label: t("menu.copyName"), icon: <DrawnIcon icon={copyIcon} />, onSelect: () => copy(name) },
      { id: "discord", label: t("menu.copyDiscord"), icon: <DrawnIcon icon={copyIcon} dashed={!discord} />, disabled: !discord, onSelect: () => discord && copy(discord) },
      entry(list, row),
      { type: "divider", id: "out" },
      ...out.map((act) => entry(act, row)),
    ];
  };

  return { allowed, kick, ban, unban, remove, acts, menu, discordOf };
}

/** The same for an open join request. */
export function useRequest(serverId: string) {
  const { t } = useTranslation();
  const open = useOpenEntry(serverId);
  const later = useServer(serverId)?.maintenance;
  const answer = ({ id, name }: JoinRequest, accept: boolean) => (from: Element) =>
    void attemptInRow(from, () => api.answerRequest(serverId, id, accept), { done: t(!accept ? "players.declined" : later ? "maintenance.accepted" : "players.accepted", { name }) });

  const menu = (request: JoinRequest) => (row: Element): MenuEntry[] => [
    open(request.name),
    { id: "accept", label: t("menu.accept"), icon: <DrawnIcon icon={check} />, onSelect: () => answer(request, true)(row) },
    { id: "decline", label: t("menu.decline"), icon: <DrawnIcon icon={close} />, onSelect: () => answer(request, false)(row) },
    { type: "divider", id: "copies" },
    { id: "copy", label: t("menu.copyName"), icon: <DrawnIcon icon={copyIcon} />, onSelect: () => copy(request.name) },
    { id: "discord", label: t("menu.copyDiscord"), icon: <DrawnIcon icon={copyIcon} />, onSelect: () => copy(request.discord) },
  ];

  return { answer, menu };
}
