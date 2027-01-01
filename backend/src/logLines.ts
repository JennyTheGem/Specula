import type { LogLine } from "../../shared/server.ts";

/** In characters. */
export const LONGEST_LINE = 2000;
/** In bytes, so much of a line is held while it arrives: 2,000 characters of four bytes, and what stands before them. */
const MOST_HELD = 4 * LONGEST_LINE + 1000;

/** When Docker got a line, in nanoseconds since 1970. Each line has its own. */
export type Stamp = bigint;

/* eslint-disable no-control-regex */
/** Control characters, and those that turn the text around them. */
const ODD = /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/;
const ESCAPE = /\x1b\[[0-?]*[ -/]*(?:[@-~]|$)|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[ -/]*[0-~]?/g;
const COLOUR = /^\x1b\[[\d;:]*m$/;
const ALL_COLOURS = /\x1b\[[\d;:]*m/g;

/** Colours stay, the page shows them. */
function clean(text: string) {
  if (!ODD.test(text)) return text;
  return text
    .replace(ESCAPE, (found) => (COLOUR.test(found) ? found : ""))
    .replaceAll("\t", "    ")
    .replace(/[\x00-\x1a\x1c-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, "");
}
/** Neither half an emoji nor half a colour at the end. */
const cut = (text: string) => (text.length <= LONGEST_LINE ? text : text.slice(0, LONGEST_LINE).replace(/[\ud800-\udbff]$|\x1b[^m]*$/, ""));
/** The text of one line that comes another way, cut the same. */
export const tidyLine = (text: string) => copy(cut(clean(text.slice(0, MOST_HELD))));
/** A piece of a text keeps all of it in memory, a copy does not. */
const copy = (text: string) => Buffer.from(text).toString();
/** Without colours, the page shows none there. Only Specula itself may be called that, see leftOut. */
function sourceOf(name: string) {
  const plain = name.replace(ALL_COLOURS, "");
  return plain.replace(/[^a-z]/gi, "").toLowerCase() === "specula" ? "" : copy(plain);
}

const LEVELS = new Map<string, LogLine["level"]>([
  ["TRACE", "debug"],
  ["DEBUG", "debug"],
  ["INFO", "info"],
  ["WARN", "warn"],
  ["WARNING", "warn"],
  ["ERROR", "error"],
  ["SEVERE", "error"],
  ["FATAL", "error"],
]);
const LEVEL = `(?<level>${[...LEVELS.keys()].join("|")})`;
const COLOURS = "(?:\\x1b\\[[\\d;:]*m)*";
// Forge has the date and parts of a second too.
const TIME = "\\[(?:\\S{1,20} )?\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d{1,9})?";
/** How a line begins, for each kind of server. Ours is the first one, from specula-log4j2.xml. */
const HEADS = [
  // [12:00:00] [Server thread/INFO]: text, with [who]: for Forge and NeoForge, with (who) for Fabric and Quilt
  new RegExp(`^${COLOURS}${TIME}\\] \\[(?<source>.{1,200}?)/${LEVEL}\\](?:: | \\[(?<who>[^\\]]{0,200})\\]: | \\((?<name>[^)]{0,200})\\) )`),
  // [12:00:00 INFO]: text, from Paper and Purpur
  new RegExp(`^${COLOURS}${TIME} ${LEVEL}\\]: `),
  // [12:00:00] [INFO] [FabricLoader/GameProvider]: text, before Minecraft's own log is there
  new RegExp(`^${COLOURS}${TIME}\\] \\[${LEVEL}\\] \\[(?<who>[^\\]]{0,200})\\]: `),
  // The image itself, before the server starts and while it stops. Its tabs are spaces by now.
  new RegExp(`^${COLOURS}\\[(?<source>init)\\] (?:${COLOURS}\\[${LEVEL}\\] )?`),
  new RegExp(`^${COLOURS}\\[(?<source>mc-image-helper)\\] [\\d:.]{8,12} ${LEVEL} *: `),
  new RegExp(`^\\S{19,35} {4}${LEVEL} {4}(?<source>mc-server-runner) {4}`),
];
/* eslint-enable no-control-regex */

/** What Minecraft itself writes needs no name before it. */
const MINECRAFT = /^(?:net\.minecraft\.|com\.mojang\.|minecraft\/|mojang\/|Minecraft$)/;
/** The mod or plugin that wrote it: the end of a class, the whole name of anything else. */
const whoOf = (name: string) => (MINECRAFT.test(name) ? "" : name.replace(/\/$/, "").replace(/^(?:[\w$]+\.)+(?=[\w$])/, ""));

/**
 * Makes lines out of the bytes of a log, which strangers wrote. Docker puts a time before each line.
 * What fits no form stays as it is, with the level of the line before, as in a stack trace.
 */
export function readLines(each: (line: LogLine, stamp: Stamp) => void) {
  const held = Buffer.alloc(MOST_HELD);
  let filled = 0;
  let level: LogLine["level"] = "info";
  let source = "";
  let stamp: Stamp = 0n;
  // Of the second it is in. Many lines share one.
  let second = "";
  let secondAt = 0n;
  let time = "";

  /** Docker's time in front, 2027-01-01T12:00:00.000000000Z, or with the hours of a zone. Returns where the text begins. */
  function readStamp(bytes: Buffer) {
    const [all = "", day, ns, zone] = /^([\d-]{10}T[\d:]{8})\.(\d{9})(Z|[+-]\d{2}:\d{2}) /.exec(bytes.toString("latin1", 0, 40)) ?? [];
    if (!day) return 0;
    if (second !== day + zone) {
      const at = Date.parse(day + zone);
      if (Number.isNaN(at)) return 0;
      second = day + zone;
      secondAt = BigInt(at) * 1_000_000n;
      // The container has the time zone of this process.
      time = new Date(at).toTimeString().slice(0, 8);
    }
    stamp = secondAt + BigInt(ns);
    return all.length;
  }

  function line(bytes: Buffer) {
    const from = readStamp(bytes);
    let text = bytes.toString("utf8", from);
    // Cut in the middle of a character.
    if (bytes.length === MOST_HELD) text = text.replace(/\ufffd$/, "");
    text = clean(text);
    for (const head of HEADS) {
      const found = head.exec(text);
      if (!found) continue;
      const parts = found.groups as { level?: string; source?: string; who?: string; name?: string };
      level = LEVELS.get(parts.level ?? "INFO")!;
      source = sourceOf(parts.source ?? "");
      const writer = whoOf(parts.who ?? parts.name ?? "");
      text = (writer && `[${writer}] `) + text.slice(found[0].length);
      break;
    }
    each({ level, message: copy(cut(text)), source, time }, stamp);
  }

  return (chunk: Buffer) => {
    for (let at = 0; at < chunk.length; ) {
      const found = chunk.indexOf(10, at);
      const end = found < 0 ? chunk.length : found;
      if (found >= 0 && filled === 0) line(chunk.subarray(at, Math.min(end, at + MOST_HELD)));
      else {
        filled += chunk.copy(held, filled, at, end);
        if (found < 0) return;
        line(held.subarray(0, filled));
        filled = 0;
      }
      at = end + 1;
    }
  };
}
