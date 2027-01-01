const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** How long a ban can last, in ms. Null is forever. */
export const BAN_TIMES: (number | null)[] = [HOUR, DAY, 7 * DAY, null];
export const isBanTime = (value: unknown) => (BAN_TIMES as unknown[]).includes(value);
