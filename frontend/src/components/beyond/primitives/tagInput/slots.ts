// Where a dragged chip lands. A slot is the middle of the place it would take in one of the possible orders, worked
// out with the row breaks of that order, so the answer depends on the pointer alone and never on chips still moving.

export type Point = { x: number; y: number };

// How much nearer another slot must be before the chip leaves the one it has, in px.
const STICK = 4;
// Sideways travel, in px, from one order to the next where several put the chip in the same place.
const STEP = 24;

/** The index of the slot nearest to `at`: first the row, then the place in it. `row` is the height of a chip.
 *  A chip that wraps to the start of a row has that one place in several orders: there, further along the row is a later order. */
export function slotAt(at: Point, slots: readonly Point[], current: number, row: number, rtl = false): number {
    const now = slots[current];
    const dy = (s: Point) => Math.abs(s.y - at.y);
    const dx = (s: Point) => Math.abs(s.x - at.x);
    let line = slots.reduce((a, b) => (dy(b) < dy(a) ? b : a));
    if (dy(now) <= dy(line) + STICK) line = now;
    // A row with the text field in it is a little taller, so the middles of one row differ by a few px.
    const inLine = (s: Point) => Math.abs(s.y - line.y) < row / 2;
    let best = -1;
    slots.forEach((s, i) => {
        if (inLine(s) && (best < 0 || dx(s) < dx(slots[best]))) best = i;
    });
    if (inLine(now) && dx(now) <= dx(slots[best]) + STICK) best = current;

    const same = slots.flatMap((s, i) => (inLine(s) && Math.abs(s.x - slots[best].x) < 1 ? [i] : []));
    const past = (at.x - slots[best].x) * (rtl ? -1 : 1);
    const order = (by: number) => same[Math.min(same.length - 1, Math.max(0, Math.round((same.length - 1) / 2 + by / STEP)))];
    return order(past - STICK) <= current && current <= order(past + STICK) && same.includes(current) ? current : order(past);
}
