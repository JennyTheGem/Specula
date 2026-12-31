import { randomBytes } from "node:crypto";
import { DIFFICULTIES, GAME_MODES, isGameValue, readGame, type GameSettings, type SavedGame } from "../../shared/game.ts";
import { compareVersions, PLAIN } from "../../shared/minecraftVersions.ts";
import type { Db } from "./db.ts";
import type { SecretBox } from "./secretBox.ts";
import { serverFiles } from "./serverFiles.ts";

/** What one start runs with. ownJar: it can be another version than the typed one, so it gets the lines of every range. maintenance: it is on, so the whitelist is too, whatever the settings say. */
export type StartsWith = { game: SavedGame; version: string; ownJar: boolean; maintenance: boolean };

/** Nobody can save them again. */
const FIXED = new Set(["seed", "hardcore"]);
const SEED_LENGTH = 200;

/** A saved setting that isGameValue refuses. Nothing starts with a guess. It names the setting, never its value. */
export class GameSettingError extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`The Minecraft setting ${key} is not valid.${FIXED.has(key) ? "" : " Save it again in the settings."}`);
    this.key = key;
  }
}

/** So that java.util.Properties reads exactly this value. Plain ASCII, because newer versions read the file as UTF-8 and older ones as Latin-1. */
export const escapeValue = (value: string) =>
  value.replace(/^ |[\\=:#!]|[^ -~]/g, (unit) => (/[ -~]/.test(unit) ? `\\${unit}` : `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`));

/** Gives a saved setting, or throws a GameSettingError. */
function checked(saved: SavedGame) {
  const game = readGame(saved);
  return <Key extends keyof GameSettings>(key: Key): GameSettings[Key] => {
    const value: unknown = game[key];
    const right = key === "seed" ? typeof value === "string" && value.length <= SEED_LENGTH && !/[\p{Cc}\u2028\u2029]/u.test(value) : key === "hardcore" ? typeof value === "boolean" : isGameValue("game", key, value);
    if (!right) throw new GameSettingError(key);
    return value as GameSettings[Key];
  };
}

/** The whole text of server.properties. Every line Specula knows is in it, none is left to Minecraft's default. */
export function serverProperties({ game, version, ownJar, maintenance }: StartsWith, rconPassword: string): string {
  // Any other would silently leave lines out.
  if (!PLAIN.test(version)) throw new Error("The Minecraft version is not plain numbers.");
  const get = checked(game);
  const before = (first: string) => ownJar || compareVersions(version, first) < 0;
  // Newer versions read the number too.
  const asNumber = before("1.14");
  const bottom = get("messageBottom");
  // From 1.21.9 on these are world rules, all on until someone sets them after the start.
  const untilRules = { pvp: get("pvp"), "spawn-monsters": get("monsters"), "allow-nether": get("nether"), "enable-command-block": get("commandBlocks") };
  const lines: Record<string, string | number | boolean> = {
    "online-mode": true,
    "server-port": 25565,
    "level-name": "world",
    "op-permission-level": 3,
    "function-permission-level": 2,
    "enable-rcon": true,
    "rcon.port": 25575,
    "rcon.password": rconPassword,
    "broadcast-rcon-to-ops": false,
    "enable-query": false,
    "enable-jmx-monitoring": false,
    "management-server-enabled": false,
    "accepts-transfers": false,
    // It sent data about the server to Mojang.
    ...(before("1.18") && { "snooper-enabled": false }),

    "white-list": get("whitelist") || maintenance,
    "enforce-whitelist": false,
    "max-players": get("maxPlayers"),
    motd: get("messageTop") + (bottom && `\n${bottom}`),
    "hide-online-players": !get("showPlayers"),
    "resource-pack": get("resourcePack"),
    "require-resource-pack": get("resourcePackRequired"),
    "player-idle-timeout": get("idleKick"),
    "log-ips": get("logAddresses"),
    difficulty: asNumber ? DIFFICULTIES.indexOf(get("difficulty")) : get("difficulty"),
    gamemode: asNumber ? GAME_MODES.indexOf(get("gameMode")) : get("gameMode"),
    "force-gamemode": get("forceGameMode"),
    ...(before("1.21.9") && untilRules),
    "spawn-protection": get("spawnProtection"),
    "max-world-size": get("worldBorder"),
    "view-distance": get("viewDistance"),
    "simulation-distance": get("simulationDistance"),
    // A world that is there keeps its own seed. 1.12.2 goes by this line for hardcore, so it has to be what the world was made with.
    "level-seed": get("seed"),
    hardcore: get("hardcore"),
  };
  return Object.entries(lines)
    .map(([key, value]) => `${key}=${escapeValue(String(value))}\n`)
    .join("");
}

type Stores = { config: { dataDir: string }; db: Db; secrets: SecretBox };
const purposeOf = (id: string) => `rconPassword ${id}`;

/** ONLY while Docker says that this server does not run, and one start at a time for each server, until its container has read the file. A new RCON password, stored first, then server.properties. The icon comes before both. Throws a GameSettingError or a ServerFolderError, or what the disk says: then the old file and its password stay, and nothing may start. */
export async function prepareStart({ config, db, secrets }: Stores, id: string, start: StartsWith): Promise<void> {
  const password = randomBytes(32).toString("hex");
  const text = serverProperties(start, password);
  const icon = checked(start.game)("icon");
  const files = serverFiles(config.dataDir, id);
  if (icon) await files.write("server-icon.png", Buffer.from(icon.slice(icon.indexOf(",") + 1), "base64"));
  else await files.remove("server-icon.png");
  // No await from here to the write. A server removed meanwhile would get a secret that nobody deletes any more.
  if (!db.prepare("SELECT 1 FROM servers WHERE id = ? AND removedAt IS NULL").get(id)) throw new Error("This server is not there any more.");
  const purpose = purposeOf(id);
  const before = db.prepare<[string], Buffer>("SELECT sealed FROM secrets WHERE purpose = ?").pluck().get(purpose);
  const mine = secrets.seal(password, purpose);
  db.prepare("INSERT INTO secrets (purpose, sealed) VALUES (?, ?) ON CONFLICT DO UPDATE SET sealed = excluded.sealed").run(purpose, mine);
  await files.write("server.properties", text).catch((error: unknown) => {
    // Only its own: another start or the removal can have come in between.
    if (before) db.prepare("UPDATE secrets SET sealed = ? WHERE purpose = ? AND sealed = ?").run(before, purpose, mine);
    throw error;
  });
}

/** The one of the last start, or null: never started, or forget-secrets deleted it. The next start makes a new one. */
export function rconPasswordOf({ db, secrets }: Pick<Stores, "db" | "secrets">, id: string): string | null {
  const sealed = db.prepare<[string], Buffer>("SELECT sealed FROM secrets WHERE purpose = ?").pluck().get(purposeOf(id));
  return sealed ? secrets.open(sealed, purposeOf(id)) : null;
}

/** Goes along with a removed server, in the same transaction. */
export const forgetRconPassword = (db: Db, id: string) => void db.prepare("DELETE FROM secrets WHERE purpose = ?").run(purposeOf(id));
