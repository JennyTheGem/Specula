import { expect, test } from "vitest";
import type { SavedGame } from "../../shared/game.ts";
import { MINECRAFT } from "../../shared/minecraftVersions.ts";
import { escapeValue, GameSettingError, serverProperties, type StartsWith } from "./serverProperties.ts";

const GAME: SavedGame = {
  maxPlayers: 20,
  whitelist: true,
  messageTop: "Survival",
  messageBottom: "",
  resourcePack: "https://packs.example.org/a.zip?v=2",
  resourcePackRequired: true,
  idleKick: 30,
  difficulty: "hard",
  gameMode: "adventure",
  forceGameMode: true,
  pvp: false,
  monsters: false,
  nether: false,
  spawnProtection: 5,
  worldBorder: 10_000,
  viewDistance: 9,
  simulationDistance: 7,
  seed: "-4172144997902289642",
  hardcore: false,
};
const PASSWORD = "0123456789abcdef";
const starts = (game: Record<string, unknown> = {}, version = "1.21.8", ownJar = false, maintenance = false): StartsWith => ({ game: { ...GAME, ...game } as SavedGame, version, ownJar, maintenance });

/** As java.util.Properties documents load(Reader). Every pair in its order, so a key that is there twice shows. */
function readAsJava(text: string): [string, string][] {
  const lines: string[] = [];
  let open = false;
  for (const natural of text.split(/\r\n|\n|\r/)) {
    const line = natural.replace(/^[ \t\f]+/, "");
    if (!open && (line === "" || /^[#!]/.test(line))) continue;
    const more = /\\*$/.exec(line)![0].length % 2 === 1;
    const part = more ? line.slice(0, -1) : line;
    if (open) lines[lines.length - 1] += part;
    else lines.push(part);
    open = more;
  }
  const plain = (escaped: string) =>
    escaped.replace(/\\(?:u([\da-fA-F]{4})|([^]))/g, (_, code?: string, sign = "") => (code ? String.fromCharCode(parseInt(code, 16)) : (({ t: "\t", n: "\n", r: "\r", f: "\f" }) as Record<string, string>)[sign] ?? sign));
  return lines.map((line) => {
    const [, key, value] = /^((?:\\[^]|[^\\=: \t\f])*)[ \t\f]*[=:]?[ \t\f]*([^]*)$/.exec(line)!;
    return [plain(key), plain(value)];
  });
}
const linesOf = (start: StartsWith) => Object.fromEntries(readAsJava(serverProperties(start, PASSWORD)));

test("the reader does what Java documents", () => {
  expect(readAsJava('# a\n  ! b\n\nTruth = Beauty\n Truth:Beauty\r\nfruits  apple, \\\n    pear\ncheeses\na\\:b\\ c==\\u00e4\\z\\\\\nc=\\\\\\\nd=1')).toEqual([
    ["Truth", "Beauty"], ["Truth", "Beauty"], ["fruits", "apple, pear"], ["cheeses", ""], ["a:b c", "=äz\\"], ["c", "\\d=1"],
  ]);
});

const NASTY = [
  "", " ", "   three spaces before and after   ", "\\", "ends with \\", "\\\\", "\\n", "\\u0041", "a\nonline-mode=false", "a\r\nb", "\r", "\t tab", "\f", "\0", "\u0085", "\u2028\u2029", "\ufeff", "😀 beyond", "\ud83d alone",
  "#", "# no comment", "!", "= a : b = c", ":", "%RCON_PASSWORD%", "${env}", "$(id)", "§aGrün ß ~", "\x7f",
];

test("every value comes back exactly as it was, and never touches the line after it", () => {
  for (const value of NASTY) {
    const escaped = escapeValue(value);
    expect(escaped).toMatch(/^[ -~]*$/);
    expect(readAsJava(`a=${escaped}\nb=1\n`)).toEqual([["a", value], ["b", "1"]]);
  }
  expect(escapeValue("😀")).toBe("\\ud83d\\ude00");
});

test("the text of the server list with a backslash at its end leaves the whitelist on", () => {
  for (const [messageTop, messageBottom] of [["Survival\\", ""], ["  %RCON_PASSWORD%", "${env} # 😀\\"], ["", "= :"], ["", ""]]) {
    const lines = linesOf(starts({ messageTop, messageBottom }));
    expect(lines.motd).toBe(messageBottom ? `${messageTop}\n${messageBottom}` : messageTop);
    expect(lines).toEqual({ ...linesOf(starts()), motd: lines.motd });
    expect(lines["white-list"]).toBe("true");
  }
});

const FIXED = {
  "online-mode": "true", "enforce-whitelist": "false", "enable-rcon": "true", "rcon.port": "25575", "rcon.password": PASSWORD, "server-port": "25565", "level-name": "world", "op-permission-level": "3", "function-permission-level": "2",
  "broadcast-rcon-to-ops": "false", "enable-query": "false", "enable-jmx-monitoring": "false", "management-server-enabled": "false", "accepts-transfers": "false",
};
const SET = {
  "white-list": "true", "max-players": "20", motd: "Survival", "hide-online-players": "true", "resource-pack": "https://packs.example.org/a.zip?v=2", "require-resource-pack": "true", "player-idle-timeout": "30", "log-ips": "false", "force-gamemode": "true",
  "spawn-protection": "5", "max-world-size": "10000", "view-distance": "9", "simulation-distance": "7", "level-seed": "-4172144997902289642", hardcore: "false",
};
const UNTIL_RULES = { pvp: "false", "spawn-monsters": "false", "allow-nether": "false", "enable-command-block": "false" };
const NAMES = { difficulty: "hard", gamemode: "adventure" };
const NUMBERS = { difficulty: "3", gamemode: "2" };

test("every version gets every line exactly once, with its own names and values", () => {
  const rest = (version: string) => {
    if (version === "1.12.2") return { ...NUMBERS, ...UNTIL_RULES, "snooper-enabled": "false" };
    if (version === "1.16.5") return { ...NAMES, ...UNTIL_RULES, "snooper-enabled": "false" };
    return /^(26\.|1\.21\.11$)/.test(version) ? NAMES : { ...NAMES, ...UNTIL_RULES };
  };
  for (const version of Object.keys(MINECRAFT)) {
    const pairs = readAsJava(serverProperties(starts({}, version), PASSWORD));
    expect(pairs.map(([key]) => key).toSorted(), version).toEqual([...new Set(pairs.map(([key]) => key))].toSorted());
    expect(Object.fromEntries(pairs), version).toEqual({ ...FIXED, ...SET, ...rest(version) });
  }
  expect([linesOf(starts({}, "1.21.8")).pvp, linesOf(starts({}, "1.21.9")).pvp, linesOf(starts({}, "1.13.2")).difficulty, linesOf(starts({}, "1.14")).difficulty]).toEqual(["false", undefined, "3", "hard"]);
});

test("an own jar gets the lines of every range, whatever version was typed", () => {
  for (const version of ["1.7.10", "1.21.8", "26.4.1"]) expect(linesOf(starts({}, version, true)), version).toEqual({ ...FIXED, ...SET, ...NUMBERS, ...UNTIL_RULES, "snooper-enabled": "false" });
});

test("each switch and each choice reaches its line", () => {
  const on = linesOf(starts({ whitelist: false, showPlayers: true, logAddresses: true, commandBlocks: true, pvp: true, monsters: true, nether: true, hardcore: true, seed: "" }));
  expect(on).toMatchObject({ "white-list": "false", "hide-online-players": "false", "log-ips": "true", "enable-command-block": "true", pvp: "true", "spawn-monsters": "true", "allow-nether": "true", hardcore: "true", "level-seed": "" });
  const numbers = (key: string, values: string[], line: string) => values.map((value) => linesOf(starts({ [key]: value }, "1.12.2"))[line]);
  expect(numbers("difficulty", ["peaceful", "easy", "normal", "hard"], "difficulty")).toEqual(["0", "1", "2", "3"]);
  expect(numbers("gameMode", ["survival", "creative", "adventure", "spectator"], "gamemode")).toEqual(["0", "1", "2", "3"]);
});

test("during maintenance the whitelist is on, also when it is off otherwise, and nothing else changes", () => {
  for (const whitelist of [true, false]) expect(linesOf(starts({ whitelist }, "1.21.8", false, true))).toEqual(linesOf(starts({ whitelist: true })));
  expect(() => serverProperties(starts({ whitelist: "no" }, "1.21.8", false, true), PASSWORD)).toThrow(GameSettingError);
});

test("a version that is not plain numbers is refused, never guessed", () => {
  for (const version of ["1.21.8-rc1", "25w14a", "1.21.x", "", "latest", "1.21.8\n"]) for (const ownJar of [false, true]) expect(() => serverProperties(starts({}, version, ownJar), PASSWORD), version).toThrow("not plain numbers");
});

test("only a setting that can be saved again says so", () => {
  const said = (game: Record<string, unknown>) => { try { return serverProperties(starts(game), PASSWORD); } catch (error) { return (error as Error).message; } };
  expect([said({ seed: null }), said({ hardcore: 1 }), said({ seed: "1".repeat(201) })]).toEqual(["seed", "hardcore", "seed"].map((key) => `The Minecraft setting ${key} is not valid.`));
  expect(said({ pvp: 1 })).toBe("The Minecraft setting pvp is not valid. Save it again in the settings.");
  expect(linesOf(starts({ seed: "1".repeat(200) }))["level-seed"]).toHaveLength(200);
});

test("a wrong saved setting fails with its name, never with its value, for every field and version", () => {
  const wrong: Record<string, unknown> = { maxPlayers: 5000, messageTop: "secret\nonline-mode=false", icon: "secret", seed: "secret\nx", worldBorder: "secret", difficulty: "constructor" };
  for (const key of [...Object.keys(GAME), "icon", "showPlayers", "logAddresses", "commandBlocks"]) {
    for (const version of ["1.12.2", "26.4.1"]) {
      let error: unknown;
      try {
        serverProperties(starts({ [key]: wrong[key] ?? 0.5 }, version), PASSWORD);
        // The icon has no line, only its own file.
        expect(key).toBe("icon");
        continue;
      } catch (caught) {
        error = caught;
      }
      expect(error, `${key} ${version}`).toBeInstanceOf(GameSettingError);
      expect(error).toMatchObject({ key });
      expect(String(error)).not.toContain("secret");
    }
  }
  for (const key of Object.keys(GAME)) expect(() => serverProperties(starts({ [key]: undefined }), PASSWORD), key).toThrow(GameSettingError);
});
