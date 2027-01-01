const MINUTE = 60_000;
const DAY_MINUTES = 24 * 60;
export * from "../../shared/banTime.ts";

/** A length of time in its largest unit, rounded up, so what is left never reads as less. */
export function spanText(ms: number, language: string | undefined) {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  const [value, unit] = minutes >= DAY_MINUTES ? [Math.ceil(minutes / DAY_MINUTES), "day"] : minutes >= 60 ? [Math.ceil(minutes / 60), "hour"] : [minutes, "minute"];
  return new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: "long" }).format(value);
}
