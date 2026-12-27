import { isTag, ownerRoot, ownerWindow } from "./dom";

// Declared in their own file, so this one stays callable from server code.
export { mergeRef, useFormReset, useMergedRef, useOwnerDocument, useStableHandler } from "./hooks";

// Typed here so apps need no Node types; every bundler that builds React replaces this expression.
declare const process: { env: { NODE_ENV?: string } };

/** True outside production builds, for dev-only warnings. Bundlers fold it to a constant, so the warnings drop out of production. */
export const isDev = process.env.NODE_ENV !== "production";

/** Joins the truthy class names (or ids) with spaces. */
export const cx = (...names: unknown[]): string => names.filter(Boolean).join(" ");

/**
 * Writes text to the clipboard, a function read now. Rejects without clipboard access, so a caller lands in error.
 * `near` is the control pressed: only the focused window may write, which can be a popout.
 */
export async function copyText(copy: string | (() => string), near?: Node | null) {
    const text = typeof copy === "function" ? copy() : copy;
    const { navigator } = ownerWindow(near);
    if (!navigator.clipboard) throw new Error("Clipboard unavailable");
    await navigator.clipboard.writeText(text);
}

// The boxes of other effects, and what they paint beside what they hold.
const EFFECT_BOXES = ".beyReveal, .beyMagnetic, .beyTiltCard, .beyTiltCard__body, .beyRipple, .beyShimmer, .beyBorderBeam, .beyEdgeGlow";
const EFFECT_PAINT = ".beyRipple__layer, .beyTiltCard__glare, .beyShimmer__sheen, .beyBorderBeam__beam, .beyEdgeGlow__light";

/** What a box of an effect holds, when that is one element alone and the box has no look of its own. */
function heldBy(box: Element) {
    const [inner, more] = [...box.children].filter((child) => !child.matches(EFFECT_PAINT));
    if (!inner || more || [...box.childNodes].some((node) => node.nodeType === 3 && node.nodeValue?.trim())) return null;
    const { backgroundColor, backgroundImage, borderTopStyle, overflowX } = getComputedStyle(box);
    const isPlain = ["", "transparent", "rgba(0, 0, 0, 0)"].includes(backgroundColor) && ["", "none"].includes(backgroundImage);
    return isPlain && ["", "none"].includes(borderTopStyle) && ["", "visible"].includes(overflowX) ? inner : null;
}

/** Calls back with the element an effect wraps, found inside the boxes of other effects: that one has the corners and the background. Again when another one takes its place. */
export function followSurface(wrapper: Element, onSurface: (surface: Element | null) => void) {
    let last: Element | null | undefined;
    const look = () => {
        observer.disconnect();
        observer.observe(wrapper, { childList: true });
        let el = wrapper.firstElementChild;
        while (el?.matches(EFFECT_BOXES)) {
            observer.observe(el, { childList: true });
            const inner = heldBy(el);
            if (!inner) break;
            el = inner;
        }
        if (el !== last) onSurface((last = el));
    };
    const observer = new (ownerWindow(wrapper).MutationObserver)(look);
    look();
    return () => observer.disconnect();
}

/** What names an item in a list. React's own type takes a symbol too once an app loads its preview types, as Next.js does. */
export type Key = string | number | bigint;

/** React keys from each item's own name, numbered when a name repeats, so a reorder or a removal keeps every row's node. */
export function stableKeys<T>(items: readonly T[], name: (item: T) => Key): string[] {
    const names = items.map((item) => String(name(item)));
    const taken = new Set(names);
    const seen = new Map<string, number>();
    return names.map((key) => {
        let n = seen.get(key);
        if (n === undefined) {
            seen.set(key, 0);
            return key;
        }
        // Past a number that is another item's own name, such as "A|1" beside two called "A".
        do n++; while (taken.has(`${key}|${n}`));
        seen.set(key, n);
        return `${key}|${n}`;
    });
}

/** A copy of `list` with the entry at `from` moved to `to`. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
    const next = list.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    return next;
}

/** What can take focus by Tab, for "is there anything focusable inside" checks. */
export const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** Controls that keep the arrow keys for themselves, so a container's own arrow keys skip them. */
export const OWN_KEYS =
    'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="spinbutton"], [role="combobox"], [role="listbox"], [role="grid"], [role="tablist"], [role="radiogroup"], [role="menu"], [role="menubar"], [role="tree"], [role="toolbar"], [data-no-keys]';

// User-perceived characters, so an emoji or an accented letter never splits in two.
const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
/** Splits text into the characters people see, falling back to code points. */
export const graphemes = (text: string): string[] => (segmenter ? [...segmenter.segment(text)].map((s) => s.segment) : [...text]);

// Whitespace a line may break at. A no-break space stays inside its word.
const SPACE = /([^\S\u00a0\u2007\u202f]+)/;
/** Text cut where a line may break. Whitespace stays a string; a word becomes its graphemes, or one part `by` word. */
export const splitWords = (text: string, by: "char" | "word" = "char"): (string | string[])[] =>
    text.split(SPACE).filter(Boolean).map((t) => (SPACE.test(t) ? t : by === "word" ? [t] : graphemes(t)));

// The resolved track count of an auto-fill grid ("180px 180px 180px"), or 0 before layout or while hidden.
export function trackCount(grid: Element): number {
    const tracks = getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean);
    return tracks.length && tracks.every((t) => t.endsWith("px")) ? tracks.length : 0;
}

/** Stable non-negative hash of a name, so a seed picks the same look everywhere. */
export function nameHash(name: string): number {
    let h = 0;
    for (const c of name.toLowerCase()) h = (h * 31 + c.codePointAt(0)!) | 0;
    return Math.abs(h);
}

/** A small seeded random (mulberry32): the same seed gives the same numbers on every device. Changing it redraws every seed. */
export function seeded(seed: number) {
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
}

/** True for the first invalid control in its form, the only one the browser's own check would focus. */
export const firstInvalid = (control: HTMLInputElement) =>
    [...(control.form?.elements ?? [control])].find((el) => (el as HTMLInputElement).willValidate && !(el as HTMLInputElement).validity.valid) === control;

type Submit = { form: HTMLFormElement | null; timer?: ReturnType<typeof setTimeout> };
const submits = new WeakMap<Node, Submit>();

/**
 * Watches for submits around `near`, and returns whether a person is submitting `form` right now.
 * A checkValidity() call while typing fires `invalid` too, and must not move focus.
 */
export function watchSubmits(near: Node | null) {
    // Every control of a form is in the same document or shadow root as the form.
    const root = ownerRoot(near);
    const known = submits.get(root);
    const state: Submit = known ?? { form: null };
    if (!known) {
        submits.set(root, state);
        const attempt = (form: HTMLFormElement | null) => {
            state.form = form;
            clearTimeout(state.timer);
            state.timer = setTimeout(() => (state.form = null));
        };
        root.addEventListener("click", (event) => {
            const el = (event.target as Element | null)?.closest?.("button, input") as HTMLInputElement | null;
            if (el?.type === "submit" || el?.type === "image") attempt(el.form);
        }, true);
        root.addEventListener("keydown", (event) => {
            if ((event as KeyboardEvent).key === "Enter" && isTag(event.target, "input")) attempt(event.target.form);
        }, true);
    }
    return (form: HTMLFormElement | null) => form !== null && state.form === form;
}

/** The url when it is http(s) or relative, else undefined: a link from model or user data must never run script. */
export function safeUrl(url: string | undefined): string | undefined {
    if (!url) return undefined;
    try {
        return /^https?:$/.test(new URL(url, "https://relative.invalid").protocol) ? url : undefined;
    } catch {
        return undefined;
    }
}

/** "a, b or c" in the reader's language, for a slot that cycles through words. */
export function wordList(words: string[], locale?: string | string[]) {
    try {
        return new Intl.ListFormat(locale, { type: "disjunction" }).format(words);
    } catch {
        return words.join(", ");
    }
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** How many trailing crumbs fit after the first one and the fold. All of them when `tail` reaches n - 1. */
export function fitTail(widths: number[], more: number, gap: number, available: number, maxItems: number) {
    const n = widths.length;
    const width = (tail: number) =>
        tail >= n - 1 ? sum(widths) + gap * (n - 1) : widths[0] + more + sum(widths.slice(n - tail)) + gap * (tail + 1);
    const all = n - 1;
    let tail = n <= maxItems ? all : Math.max(1, maxItems - 1);
    if (available <= 0) return tail;
    // 1px slack: the measured cells are fractional, clientWidth is rounded.
    while (tail > 1 && width(tail) > available + 1) tail--;
    // A fold wider than the whole trail (a short middle crumb) would flip back and forth.
    return n <= maxItems && tail < all && width(tail) >= width(all) ? all : tail;
}

/**
 * How many items fit in `available`. `ends[i]` is where item i ends with every item shown,
 * `more` the room the More button takes after the last shown item.
 */
export function fitCount(ends: number[], more: number, available: number) {
    const n = ends.length;
    // Half a pixel of slack: layout rounds, and a fit that flips on rounding would jitter.
    const fits = (size: number) => size <= available + 0.5;
    if (n === 0 || available <= 0 || fits(ends[n - 1])) return n;
    let k = n - 1;
    while (k > 0 && !fits(ends[k - 1] + more)) k--;
    return k;
}

/** True for a key an input method takes while text is still being composed: it is no Enter or Escape of ours. 229 is the key that ends it in Safari. */
export const composing = (event: { keyCode: number; isComposing?: boolean; nativeEvent?: { isComposing: boolean } }) => (event.nativeEvent ?? event).isComposing || event.keyCode === 229;

/** One short vibration, the tick a gesture gives when it arms or commits, or your own pattern in ms. True when the browser took it. */
export const haptic = (pattern: number | number[] = 8) => navigator.vibrate?.(pattern) === true;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The zone to format toDate(value) in: a plain day such as "2026-11-28" is that day everywhere, so it takes none. */
export const zoneFor = (value: Date | number | string | undefined, timeZone: string | undefined) => (typeof value === "string" && DAY.test(value) ? undefined : timeZone);

/** A Date from a date, a timestamp or a string. A bare `YYYY-MM-DD` is that day where the user is, not midnight UTC. */
export function toDate(value: Date | number | string): Date {
    const day = typeof value === "string" ? DAY.exec(value) : null;
    return day ? new Date(+day[1], +day[2] - 1, +day[3]) : new Date(value);
}
