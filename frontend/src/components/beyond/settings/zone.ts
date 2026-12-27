const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const clocks = new Map<string, Intl.DateTimeFormat>();
const clockOf = (timeZone: string) => {
    let clock = clocks.get(timeZone);
    if (!clock) {
        clock = new Intl.DateTimeFormat("en-US", {
            timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
            hour: "numeric", minute: "numeric", second: "numeric",
        });
        clocks.set(timeZone, clock);
    }
    return clock;
};

function readClock(ms: number, timeZone: string): number {
    const p = Object.fromEntries(clockOf(timeZone).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
    return new Date(0).setUTCFullYear(p.year, p.month - 1, p.day)
        + (p.hour % 24) * HOUR + p.minute * 60_000 + p.second * 1000 + (((ms % 1000) + 1000) % 1000);
}

// Offsets by zone and quarter hour, where clock changes fall. Before 1973 some zones changed on odd minutes.
const QUARTER = HOUR / 4;
const SINCE = Date.UTC(1973, 0);
const offsets = new Map<string, number>();

/**
 * The wall clock in a zone, or in the user's own, as ms since the epoch read as if it were UTC. Read it with
 * getUTC getters: a local Date cannot hold a time this machine's own clock change skips.
 */
export function wallTime(at: Date | number, timeZone?: string): number {
    const date = new Date(at);
    const ms = date.getTime();
    if (!Number.isFinite(ms) || timeZone === "UTC") return ms;
    if (timeZone === undefined) {
        return new Date(0).setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate())
            + date.getHours() * HOUR + date.getMinutes() * 60_000 + date.getSeconds() * 1000 + date.getMilliseconds();
    }
    if (ms < SINCE) return readClock(ms, timeZone);
    const key = `${timeZone} ${Math.floor(ms / QUARTER)}`;
    let offset = offsets.get(key);
    if (offset === undefined) {
        if (offsets.size > 20_000) offsets.clear();
        offset = readClock(ms, timeZone) - ms;
        offsets.set(key, offset);
    }
    return ms + offset;
}

/** The moment a zone's wall clock shows `wall`, the first of two. NaN for a time a clock change skips. */
export function fromWall(wall: number, timeZone?: string): number {
    // The offsets a day either side: one of them holds at the moment itself.
    for (const near of [wall - DAY, wall + DAY]) {
        const at = wall - (wallTime(near, timeZone) - near);
        if (wallTime(at, timeZone) === wall) return at;
    }
    return NaN;
}

/** Which day the wall clock is on, counted from 1970-01-01. */
export const wallDay = (at: Date | number, timeZone?: string) => Math.floor(wallTime(at, timeZone) / DAY);

/** Ms from a moment until the zone's next midnight. */
export function untilMidnight(at: number, timeZone?: string): number {
    const midnight = (wallDay(at, timeZone) + 1) * DAY;
    // Where the clock change skips midnight, the day starts an hour later.
    const next = fromWall(midnight, timeZone);
    return (Number.isNaN(next) ? fromWall(midnight + HOUR, timeZone) : next) - at;
}
