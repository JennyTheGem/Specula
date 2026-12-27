import { graphemes } from "../../utils";

export const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Where `query` sits in `label` as [start, end), ignoring case and accents. */
export function matchRange(label: string, query: string): [number, number] | null {
    const q = fold(query.trim());
    if (!q) return null;
    let folded = "";
    const from: number[] = [];
    const to: number[] = [];
    let at = 0;
    for (const g of graphemes(label)) {
        for (const c of fold(g)) {
            folded += c;
            from.push(at);
            to.push(at + g.length);
        }
        at += g.length;
    }
    const i = folded.indexOf(q);
    return i < 0 ? null : [from[i], to[i + q.length - 1]];
}

/** The options that contain `query`, those starting with it first. */
export function filterOptions<T extends { label: string }>(options: T[], query: string): T[] {
    if (!query.trim()) return options;
    const starts: T[] = [];
    const inside: T[] = [];
    for (const option of options) {
        const r = matchRange(option.label, query);
        if (r) (r[0] === 0 ? starts : inside).push(option);
    }
    return [...starts, ...inside];
}
