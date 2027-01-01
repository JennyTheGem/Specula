// Who may ask to join a server and what an answer changes, for the pages and the backend.
import { samePlayer } from "./playerName.ts";
import type { JoinRequest, Server } from "./server.ts";

type Behind = Pick<Server, "banned" | "discordNames">;

/** A ban counts for the name and for the Discord person who joined with it. That goes for every way to join. name is null while they have not said it. discord: who asks, if anyone knows. */
export const isShutOut = ({ banned, discordNames }: Behind, name: string | null, discord?: string | null) =>
  banned.some(({ player }) => (name !== null && samePlayer(player, name)) || (discord != null && discordNames.some((known) => samePlayer(known.player, player) && known.discord === discord)));

/** Open ones of one server. */
export const MAX_REQUESTS = 100;

/** How long an open one is kept, in ms. */
export const REQUEST_LASTS = 30 * 24 * 60 * 60_000;

/** In how many ms someone who was declined at that time can ask again, 0 for now. The wait that is saved now counts, whenever it was. A clock that was set back never makes it longer. */
export function waitAfterDecline(at: number | undefined, waitHours: number, now: number) {
  const wait = waitHours * 60 * 60_000;
  return at === undefined ? 0 : Math.min(wait, Math.max(0, at + wait - now));
}

/** What came of the form, explained at requestJoin in the contract. */
export type FormAnswer = "sent" | "note" | "listed" | "refused" | "later" | "expired" | "used";

/** The newest request of a Discord person replaces their older one. Behind a link nobody is known, so a request from there neither replaces one nor is replaced. */
export const withRequest = (requests: JoinRequest[], request: JoinRequest) => [request, ...requests.filter(({ discord }) => discord === null || discord !== request.discord)];

/** On the whitelist, by hand or by an answer: whoever asks under that name is through. */
export const listed = ({ whitelist, requests }: Pick<Server, "whitelist" | "requests">, name: string) => ({
  whitelist: [name, ...whitelist.filter((other) => !samePlayer(other, name))],
  requests: requests.filter((request) => !samePlayer(request.name, name)),
});

/** What an answer changes, null when the request is gone. Declining closes only that one. */
export function answered(server: Pick<Server, "whitelist" | "requests" | "discordNames">, id: string, accept: boolean): Partial<Server> | null {
  const request = server.requests.find((one) => one.id === id);
  if (!request) return null;
  if (!accept) return { requests: server.requests.filter((one) => one !== request) };
  const { name, discord } = request;
  return { ...listed(server, name), ...(discord !== null && { discordNames: [{ player: name, discord }, ...server.discordNames.filter((known) => !samePlayer(known.player, name))] }) };
}
