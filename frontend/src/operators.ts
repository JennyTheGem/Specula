import { LATE, run } from "./actions";
import { api, type Server } from "./api";
import { toast } from "./components/beyond/primitives/toast";
import { getToasts } from "./components/beyond/primitives/toast/toastQueue";
import i18n from "./i18n";
import { samePlayer } from "./playerName";
import { accountId, accountNow, useStore } from "./store";

/** Why nobody can lose operator on it right now, or null when they can. */
export function deopLock({ name, state, restoring }: Server): string | null {
  const why = restoring ? "restoring" : state === "starting" || state === "stopping" ? state : null;
  return why && i18n.t(`operators.locked.${why}`, { name });
}

/** The servers where they are an operator in the game. */
export const operatorOn = (servers: Server[], player: string) => servers.filter(({ operators }) => operators.some((name) => samePlayer(name, player)));
export const namesOf = (servers: Pick<Server, "name">[]) => new Intl.ListFormat(i18n.resolvedLanguage).format(servers.map(({ name }) => name));

const operatorKey = (player: string) => `operator:${player.toLowerCase()}`;

/** Takes operator away wherever they have it now, or with `only` just on the known servers. Gives those that did not do it. known: where they had it before. */
export async function takeOperator(player: string, known: Server[], only = false): Promise<Server[]> {
  const from = accountId();
  // Without the right the lists come empty: then only what was known before tells who is left.
  const blind = () => !accountNow()?.admin;
  if (blind()) return known;
  const now = () => operatorOn(useStore.getState().real, player);
  const asked = now().filter(({ id }) => !only || known.some((one) => one.id === id));
  const key = operatorKey(player);
  // What was pressed is gone by now, the account's row or the message with its button.
  const timer = setTimeout(() => accountId() === from && toast.loading(i18n.t("accounts.deopping", { player }), { key }), LATE);
  const failed = await Promise.all(asked.map(({ id }) => api.deop(id, player).then(() => null, () => id)));
  clearTimeout(timer);
  const shown = getToasts().find((one) => one.key === key && one.variant === "loading");
  if (shown) toast.dismiss(shown.id);
  if (accountId() !== from) return [];
  // Only the answer can be lost, or someone else did it.
  return (blind() ? asked : now()).filter(({ id }) => failed.includes(id));
}

function takeAgain(player: string, servers: Server[], saved: boolean) {
  let left = servers;
  const work = async () => {
    left = await takeOperator(player, servers, true);
    if (left.length) throw new Error("Still an operator");
  };
  return run(operatorKey(player), "deop", work, { done: i18n.t("accounts.deopped", { player, servers: namesOf(servers) }), failed: () => (sayStillOperator(player, left, saved), null) });
}

/** These servers did not do it. saved: the account is done for sure. */
export function sayStillOperator(player: string, servers: Server[], saved = true) {
  const from = accountId();
  // Whoever is no admin any more could only fail again.
  const again = accountNow()?.admin && { actionLabel: i18n.t("load.again"), action: () => void (accountId() === from && takeAgain(player, servers, saved)) };
  toast.error(i18n.t(saved ? "accounts.stillOperator" : "accounts.onlyStillOperator", { player, servers: namesOf(servers) }), { key: operatorKey(player), ...again });
}
