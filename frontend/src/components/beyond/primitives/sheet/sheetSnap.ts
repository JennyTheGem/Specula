import { heading, project, rubberband, unrubberband } from "../../animate/release";

// How far past the lowest rest it has to be heading to close.
export const DISMISS_OFFSET = 80;

/**
 * Where a released sheet goes. `offset` is its downward translate in px,
 * `rests` the offsets it can settle at, ascending (fully open first). Between rests a throw
 * lands where it would coast to. From the lowest rest down it closes by where it is heading;
 * from above, only a throw that would coast past that rest closes it, so a flick can stop there.
 */
export function settleSheet(offset: number, velocity: number, rests: number[]): number | "close" {
    const low = rests[rests.length - 1];
    const landing = offset + project(velocity);
    if ((offset < low ? landing : heading(offset, velocity)) > low + DISMISS_OFFSET) return "close";
    return rests.reduce((best, r) => (Math.abs(r - landing) < Math.abs(best - landing) ? r : best));
}

/**
 * Downward offsets of each rest for a panel `height` px tall, sized to the
 * largest one. `snaps` are visible heights as viewport fractions, ascending.
 */
export function sheetRests(height: number, snaps: readonly number[] | undefined): number[] {
    if (!snaps?.length) return [0];
    const top = snaps[snaps.length - 1];
    return snaps.map((f) => Math.round(height * (1 - f / top))).reverse();
}

/** What a pull runs into: `low` is the lowest rest, `size` the panel's length, `closes` whether past `low` it runs free. */
export type Limits = { low: number; size: number; stretch: number; closes: boolean };

/** The offset shown for `pull` px of pointer: free between its rests, resisting past fully open and past a rest it may not leave. */
export function shownAt(pull: number, { low, size, stretch, closes }: Limits): number {
    if (pull < 0) return stretch > 0 ? -rubberband(-pull, stretch) : 0;
    return closes || pull <= low ? pull : low + rubberband(pull - low, size);
}

// A thrown sheet can pass its stretch. Grabbed there it counts as stretched this far, or it would take meters to pull back.
const GRAB_SHARE = 0.8;

/** The pull that shows `offset`, so a grab mid flight carries on from what is on screen. */
export function pullOf(offset: number, { low, size, stretch, closes }: Limits): number {
    if (offset < 0) return stretch > 0 ? -unrubberband(Math.min(-offset, stretch * GRAB_SHARE), stretch) : 0;
    return closes || offset <= low ? offset : low + unrubberband(offset - low, size);
}

/** How much of the backdrop shows: all of it down to the lowest rest, none once the panel is gone. */
export function shadeAt(offset: number, low: number, size: number): number {
    if (offset <= low) return 1;
    return size > low ? Math.max(0, 1 - (offset - low) / (size - low)) : 0;
}
