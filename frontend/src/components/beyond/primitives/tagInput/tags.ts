import type { TagInputProps } from "./TagInput";

export type Note = { text: string; tone: "error" | "info" };

export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const charClass = (chars: string[]) => chars.map((c) => c.replace(/[\\\]^-]/g, "\\$&")).join("");

/** Splits text into tags on the given characters, and always on line breaks and tabs. */
export function splitTags(text: string, chars: string[]): string[] {
    return text.split(new RegExp(`[${charClass(chars)}\\n\\r\\t]`));
}

type Verdict = { next: string[]; added: string[]; left: string[]; note: Note | null };

/** Adds the parts that pass: trimmed, deduped (case does not count), under max and valid. The rest is `left`. */
export function addTags(
    tags: string[],
    parts: string[],
    { max, validate, labels }: { max?: number; validate?: TagInputProps["validate"]; labels: { duplicate: (t: string) => string; invalid: (t: string) => string; max: (m: number) => string } },
): Verdict {
    const next = [...tags];
    const added: string[] = [];
    const left: string[] = [];
    let error: string | null = null;
    let info: string | null = null;
    for (const part of parts) {
        const tag = part.trim();
        if (!tag) continue;
        if (next.some((t) => same(t, tag))) {
            info ??= labels.duplicate(tag);
            continue;
        }
        if (max !== undefined && next.length >= max) {
            left.push(tag);
            error ??= labels.max(max);
            continue;
        }
        const verdict = validate ? validate(tag, next) : true;
        if (verdict !== true) {
            left.push(tag);
            error ??= typeof verdict === "string" && verdict ? verdict : labels.invalid(tag);
            continue;
        }
        next.push(tag);
        added.push(tag);
    }
    const note: Note | null = error ? { text: error, tone: "error" } : info && !added.length ? { text: info, tone: "info" } : null;
    return { next, added, left, note };
}
