/** A kick or a ban that happened. The reason can be empty. until and lifted are for bans: lifted is null while it lasts, its by is null when the time ran out. A ban without both is over, and nobody knows since when: it was lifted in the game, or another one took its place. */
export type PlayerMark = { action: "kick" | "ban"; at: number; by: string; reason: string; until?: number | null; lifted?: { at: number; by: string | null } | null };
/** One player on one server. Lengths of time in ms. */
export type PlayerInfo = {
  /** Spelled as in the game. */
  name: string;
  /** Null when it is not known. Missing without the right for players, unless their join request came from Discord and is open. */
  discord?: string | null;
  /** How a list of the server calls them when that is not name, such as after a new name, null when they are not on it and someone else is there under name. Missing for every other list, and without the right for it. */
  as?: { [list in "whitelist" | "banned" | "operators"]?: string | null };
  /** Null for someone who never joined. */
  played: {
    firstSeen: number;
    /** Now, for someone who is online. */
    lastSeen: number;
    /** Null when nobody counted it: no visit since Specula notes them, and no file of Minecraft. */
    playtime: number | null;
    /** Null for someone who was not there since Specula notes visits. */
    visits: number | null;
    /** The last 14 days, today last. A day is YYYY-MM-DD in the time zone of the host. */
    days: { day: string; playtime: number }[];
    /** These four come from Minecraft's own file, null without it. */
    deaths: number | null;
    mobs: number | null;
    blocks: number | null;
    /** In blocks, a block is a metre. */
    distance: number | null;
  } | null;
  /** Since when they are on the whitelist and who put them there, null when they are not or nobody knows. link: they came by a direct invite link that this person made. Missing without the right for players, as marks. */
  listed?: { at: number; by: string; link?: true } | null;
  /** Newest first. */
  marks?: PlayerMark[];
  /** forgetPlayer finds nothing: at most a running ban is kept about them, on any server. Someone who is only an operator has it too. Only overall admins get it, it tells of other servers. */
  onlyBan?: true;
};
