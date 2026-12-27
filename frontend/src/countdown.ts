import de from "./i18n/de.json";
import en from "./i18n/en.json";

export const ACTIONS = ["restart", "stop", "backup"] as const;
export type PlannedAction = (typeof ACTIONS)[number];
/** The message is the admin's own line, empty when there is none. */
export type Countdown = { action: PlannedAction; until: number; message: string };

/** What the players of one server read. Steps are seconds before the end. An empty text means the standard one. */
export type Announce = { language: "en" | "de"; steps: number[]; start: string; countdown: string; cancelled: string };

const GAME = { en: en.countdown.game, de: de.countdown.game };
export const STANDARD_STEPS = [30 * 60, 15 * 60, 60, 10, 3, 2, 1];
export const STANDARD: Announce = { language: "en", steps: STANDARD_STEPS, start: "", countdown: "", cancelled: "" };

export const WAITS = [60, 5 * 60, 10 * 60, 15 * 60, 30 * 60];
export const MAX_WAIT = 30 * 60;
export const MAX_MESSAGE = 200;
export const MAX_TEXT = 100;
const MAX_STEPS = 20;
// From here on the chat only counts.
export const LAST = 3;

const cut = (text: string, max: number) =>
  Array.from(text.trim().slice(0, 2 * max))
    .slice(0, max)
    .join("")
    .trimEnd();
/** One line of plain text. */
export const plain = (text: string, max: number) => cut(text.replace(/[\p{Cc}\u2028\u2029]+/gu, " "), max);
/** The same, but line breaks stay. */
export const plainLines = (text: string, max: number) => cut(text.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/(?:(?!\n)\p{Cc})+/gu, " "), max);

export const isWait = (seconds: number) => Number.isInteger(seconds) && seconds >= 1 && seconds <= MAX_WAIT;

/** The settings as they are stored. Throws on what no form sends. */
export function checkAnnounce({ language, steps, start, countdown, cancelled }: Announce): Announce {
  if (!Object.hasOwn(GAME, language)) throw new Error("Unknown language");
  if (!Array.isArray(steps) || steps.length > MAX_STEPS || !steps.every(isWait)) throw new Error("A step is 1 second to 30 minutes");
  return {
    language,
    steps: [...new Set(steps)].sort((a, b) => b - a),
    start: plain(start, MAX_TEXT),
    countdown: plain(countdown, MAX_TEXT),
    cancelled: plain(cancelled, MAX_TEXT),
  };
}

/** "15 minutes", in full words. */
export function timeText(seconds: number, language: string | undefined) {
  const minutes = seconds % 60 === 0;
  return new Intl.NumberFormat(language, { style: "unit", unit: minutes ? "minute" : "second", unitDisplay: "long" }).format(minutes ? seconds / 60 : seconds);
}

/** "4:05" */
export const clockText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

type Text = "start" | "countdown" | "cancelled";
export const standardText = (language: Announce["language"], text: Text) => GAME[language][text];

/** One of the texts, filled in. Never through i18next, so an own text cannot use its syntax. */
export function gameText(announce: Announce, text: Text, action: PlannedAction, seconds?: number) {
  const { language } = announce;
  const filled = (announce[text].trim() || standardText(language, text)).replaceAll("{action}", GAME[language][action]);
  return seconds === undefined ? filled : filled.replaceAll("{time}", timeText(seconds, language));
}

export type ChatLine = { left: number; text: string };

/** Everything the chat says, and how many seconds are left then. The wait itself always comes first. */
export function chatLines(announce: Announce, action: PlannedAction, seconds: number, message: string): ChatLine[] {
  const own = plain(message, MAX_MESSAGE);
  return [
    // A planned job that starts late has odd seconds left. Nobody reads "in 643 seconds".
    { left: seconds, text: gameText(announce, "start", action, seconds > 60 ? Math.ceil(seconds / 60) * 60 : seconds) },
    ...(own ? [{ left: seconds, text: own }] : []),
    ...announce.steps.filter((left) => left < seconds).map((left) => ({ left, text: left <= LAST ? String(left) : gameText(announce, "countdown", action, left) })),
  ];
}
