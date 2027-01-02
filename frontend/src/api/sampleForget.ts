import { samePlayer } from "../playerName";
import type { Server } from "./types";

/** persons: their names in Discord. */
type Who = { name: string; persons: string[] };

/** What a server keeps of someone who is forgotten. Every field is here, so a new one has to say what happens to the names in it. */
const FIELDS: { [Field in keyof Server]: "stays" | ((value: Server[Field], is: (name: string) => boolean, isPerson: (discord: string | null) => boolean) => Server[Field]) } = {
  whitelist: (names, is) => names.filter((name) => !is(name)),
  discordNames: (known, is) => known.filter(({ player }) => !is(player)),
  // Also what the same person asked for under another name.
  requests: (open, is, isPerson) => open.filter(({ name, discord }) => !is(name) && !isPerson(discord)),
  // Typed on the report page it is a name in the game, not one in Discord.
  reports: (open, is, isPerson) => open && open.filter(({ from, player, by }) => !is(player) && !(from === "page" ? is(by) : isPerson(by))),
  // Until it ends.
  banned: "stays",
  // Minecraft's own list, Specula only reads it.
  operators: "stays",
  // Nobody is forgotten while they play.
  online: "stays",
  onlineKnown: "stays",
  // No player in these. links and countdown name accounts.
  id: "stays",
  name: "stays",
  type: "stays",
  version: "stays",
  world: "stays",
  address: "stays",
  accent: "stays",
  icon: "stays",
  state: "stays",
  since: "stays",
  trouble: "stays",
  restartAfterCrash: "stays",
  nextTryAt: "stays",
  stopOnLowDisk: "stays",
  restartNeeded: "stays",
  maxPlayers: "stays",
  memory: "stays",
  cpu: "stays",
  links: "stays",
  joinNote: "stays",
  discordBans: "stays",
  backups: "stays",
  backingUp: "stays",
  restoring: "stays",
  restored: "stays",
  map: "stays",
  countdown: "stays",
  maintenance: "stays",
  commands: "stays",
  nextJob: "stays",
  mods: "stays",
};

/** Only the fields that are different without them. */
export function withoutPlayer(server: Server, { name, persons }: Who): Partial<Server> {
  const is = (other: string) => samePlayer(other, name);
  const isPerson = (discord: string | null) => discord !== null && persons.includes(discord);
  const changed = Object.entries(FIELDS).flatMap(([field, rule]) => {
    if (rule === "stays") return [];
    const before = server[field as keyof Server] as unknown[] | null;
    const after = (rule as (value: unknown, ...is: unknown[]) => unknown[] | null)(before, is, isPerson);
    return after?.length === before?.length ? [] : [[field, after]];
  });
  return Object.fromEntries(changed);
}
