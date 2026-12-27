const MINUTE = 60_000;
const DAY_MINUTES = 24 * 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long a ban can last, in ms. Null is forever. */
export const BAN_TIMES: (number | null)[] = [HOUR, DAY, 7 * DAY, null];
export const isBanTime = (value: unknown) => (BAN_TIMES as unknown[]).includes(value);

/** A length of time in its largest unit, rounded up, so what is left never reads as less. */
export function spanText(ms: number, language: string | undefined) {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  const [value, unit] = minutes >= DAY_MINUTES ? [Math.ceil(minutes / DAY_MINUTES), "day"] : minutes >= 60 ? [Math.ceil(minutes / 60), "hour"] : [minutes, "minute"];
  return new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: "long" }).format(value);
}
