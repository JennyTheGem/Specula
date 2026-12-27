/**
 * Where rows of any size start, with a gap between them. Finding a row, reading where it starts and changing
 * its size each take log(count) steps (a tree of partial sums), so 100,000 rows cost a scroll next to nothing.
 */
export class RowOffsets {
    readonly count: number;
    gap: number;
    /** The size of every row, while they all share one. */
    private every = 0;
    private sizes: Float64Array | null = null;
    private sums: Float64Array | null = null;

    constructor(count: number, size: number | ((row: number) => number), gap = 0) {
        this.count = count;
        this.gap = gap;
        this.fill(size);
    }

    /** Sizes every row anew. */
    fill(size: number | ((row: number) => number)) {
        const n = this.count;
        if (typeof size === "number") {
            this.every = size;
            this.sizes = this.sums = null;
            return;
        }
        const sizes = new Float64Array(n);
        const sums = new Float64Array(n + 1);
        for (let i = 1; i <= n; i++) {
            const px = size(i - 1);
            sizes[i - 1] = px > 0 && Number.isFinite(px) ? px : 0;
            sums[i] += sizes[i - 1];
            const up = i + (i & -i);
            if (up <= n) sums[up] += sums[i];
        }
        this.sizes = sizes;
        this.sums = sums;
    }

    /** Changes the gap. */
    spread(gap: number) {
        this.gap = gap;
    }

    size(row: number) {
        return this.sizes ? this.sizes[row] : this.every;
    }

    /** Changes one row. Only after a fill() with a function. */
    set(row: number, size: number) {
        const { sizes, sums } = this;
        if (!sizes || !sums) return;
        const by = size - sizes[row];
        sizes[row] = size;
        for (let i = row + 1; i <= this.count; i += i & -i) sums[i] += by;
    }

    /** Where a row starts. */
    start(row: number) {
        let sum = row * this.gap;
        if (!this.sums) return sum + row * this.every;
        for (let i = row; i > 0; i -= i & -i) sum += this.sums[i];
        return sum;
    }

    /** The end of the last row: no gap follows it. */
    get total() {
        return this.count ? this.start(this.count) - this.gap : 0;
    }

    /** The row at `y`, clamped to the rows. The gap after a row counts as that row. */
    at(y: number) {
        const last = Math.max(0, this.count - 1);
        if (!(y > 0)) return 0;
        const { sums } = this;
        if (!sums) return this.every + this.gap > 0 ? Math.min(last, Math.floor(y / (this.every + this.gap))) : 0;
        let row = 0;
        for (let step = 1 << (31 - Math.clz32(this.count)); step > 0; step >>= 1) {
            const next = row + step;
            if (next > this.count) continue;
            const size = sums[next] + step * this.gap;
            if (size > y) continue;
            row = next;
            y -= size;
        }
        return Math.min(last, row);
    }

    /** How many rows start above `y`. */
    before(y: number) {
        if (!this.count || y <= 0) return 0;
        const row = this.at(y);
        return this.start(row) < y ? row + 1 : row;
    }

    /** Rows `[start, end)` that cover the view plus `overscan` rows past each edge. */
    range(y: number, view: number, overscan: number): [number, number] {
        if (!this.count) return [0, 0];
        const start = Math.max(0, this.at(y) - overscan);
        return [start, Math.max(start, Math.min(this.count, this.before(y + view) + overscan))];
    }

    /** How many rows a page key moves from `row`: the rows that fit in the view, one at least. */
    page(row: number, view: number, back: boolean) {
        if (!back) {
            const bottom = this.start(row) + view;
            const to = this.at(bottom);
            return Math.max(1, to - row - (this.start(to) + this.size(to) > bottom ? 1 : 0));
        }
        const top = this.start(row) + this.size(row) - view;
        const to = this.at(top);
        return Math.max(1, row - (this.start(to) < top ? to + 1 : to));
    }
}
