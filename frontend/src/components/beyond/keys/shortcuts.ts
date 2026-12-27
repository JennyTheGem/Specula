"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

import { activeElement, eventTarget, inInert, isHTMLElement, isTag, ownerWindow } from "../dom";
import { useOwnerDocument } from "../hooks";
import { useBeyondSettings } from "../settings/settings";

export type ShortcutOptions = {
    /** What it does, in sentence case: "Open the command menu". Only labelled shortcuts are listed. */
    label?: string;
    /** The heading it is listed under: "Files". */
    group?: string;
    /** False unregisters it. Defaults to true. */
    enabled?: boolean;
    /** Also fires while focus is in a text field. Off by default, so the key types instead. */
    allowInInputs?: boolean;
    /** Also fires while a modal dialog is open. Off by default, the page under a modal is inert. */
    overModal?: boolean;
    /** Defaults to true: the browser's own action for the keys is cancelled. */
    preventDefault?: boolean;
    /** False leaves it out of ShortcutHelp. ShortcutRecorder still names it as the one that has the keys. */
    listed?: boolean;
    /** Asked on the press. False leaves the keys to the next shortcut that has them, then to the page. */
    when?: (event: KeyboardEvent) => boolean;
    /** An element in the window the keys are pressed in, when that is another one than the provider's. */
    near?: RefObject<Node | null>;
};

/** A registered shortcut as the list shows it. */
export type ShortcutInfo = { keys: string; label: string; group?: string };

type Entry = ShortcutInfo & {
    id: number;
    /** Where its keys are pressed: the window its provider is in. */
    view: Window;
    options: ShortcutOptions;
    latest: { current: { handler: (event: KeyboardEvent) => void; when?: (event: KeyboardEvent) => boolean } };
};

const MODS: Record<string, "mod" | "ctrl" | "meta" | "alt" | "shift"> = {
    mod: "mod", ctrl: "ctrl", control: "ctrl", meta: "meta", cmd: "meta", command: "meta", alt: "alt", option: "alt", opt: "alt", shift: "shift",
};
const NAMES: Record<string, string> = {
    esc: "escape", space: " ", return: "enter", del: "delete", plus: "+",
    up: "arrowup", down: "arrowdown", left: "arrowleft", right: "arrowright",
};
// Physical keys, for when a modifier changes the character typed (Option+K on a Mac types "˚").
const CODES: Record<string, string> = {
    "/": "Slash", ".": "Period", ",": "Comma", ";": "Semicolon", "'": "Quote", "[": "BracketLeft", "]": "BracketRight",
    "-": "Minus", "=": "Equal", "`": "Backquote", "\\": "Backslash",
};
const NOT_TYPED = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image"]);

/** True on a Mac, where Mod is Command. The same test Kbd draws its caps with. */
export const isCommandPlatform = () => {
    if (typeof navigator === "undefined") return false;
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    return /^mac/i.test(nav.userAgentData?.platform || nav.platform || "");
};

const ARIA_NAMES: Record<string, string> = {
    ctrl: "Control", " ": "Space", arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft", arrowright: "ArrowRight", pageup: "PageUp", pagedown: "PageDown",
};

/** "mod+k" to the aria-keyshortcuts form, "Control+K". Aliases take their key value name: "cmd+esc" is "Meta+Escape". */
export const ariaKeys = (keys: string, command: boolean) =>
    (keys.match(/\+$|[^+]+/g) ?? [])
        .map((raw) => {
            const part = raw.trim().toLowerCase();
            const mod = MODS[part];
            const k = mod === "mod" ? (command ? "meta" : "ctrl") : (mod ?? NAMES[part] ?? part);
            return ARIA_NAMES[k] ?? (k.length < 2 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1));
        })
        .join("+");

/** "mod+shift+k" to its modifiers and key. A trailing "+" is the plus key. */
function parse(keys: string, command: boolean) {
    const mods = { ctrl: false, meta: false, alt: false, shift: false };
    let key = "";
    for (const raw of keys.toLowerCase().match(/\+$|[^+]+/g) ?? []) {
        const part = raw.trim();
        const mod = MODS[part];
        if (mod === "mod") mods[command ? "meta" : "ctrl"] = true;
        else if (mod) mods[mod] = true;
        else key = NAMES[part] ?? part;
    }
    return { key, ...mods };
}

/** One key that types a character, with no Ctrl, Alt or Command. The provider's keyShortcuts setting turns these off (WCAG 2.1.4). */
export function isCharacterKey(keys: string) {
    const c = parse(keys, false);
    return c.key.length === 1 && !c.ctrl && !c.meta && !c.alt;
}

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** How `event` presses `keys`: by the key's label on this keyboard, only by its place on it, or not at all. */
function pressed(keys: string, event: KeyLike, command: boolean): "label" | "place" | null {
    const c = parse(keys, command);
    if (!c.key || event.ctrlKey !== c.ctrl || event.metaKey !== c.meta || event.altKey !== c.alt) return null;
    // Autofill sends keydown with no key.
    const typed = (event.key ?? "").toLowerCase();
    // "?" is whatever Shift gives on this layout, so Shift is not compared for a symbol.
    if (c.key.length === 1 && !/[a-z0-9]/.test(c.key) && !c.shift && typed === c.key) return "label";
    if (event.shiftKey !== c.shift) return null;
    if (typed === c.key) return "label";
    const digit = /^\d$/.test(c.key);
    const code = /^[a-z]$/.test(c.key) ? `Key${c.key.toUpperCase()}` : digit ? `Digit${c.key}` : CODES[c.key];
    // A French digit row types symbols without Shift. Option+E on a Mac is a dead key.
    const altered = (typed.length === 1 || typed === "dead") && (c.alt || c.shift || typed > "~" || (digit && !/[a-z0-9]/.test(typed)));
    return altered && code !== undefined && event.code === code ? "place" : null;
}

// client-only: reads a key event.
/** True when `event` presses `keys`. Mod is Command on a Mac and Control elsewhere. */
export const matchShortcut = (keys: string, event: KeyLike, command = isCommandPlatform()): boolean => pressed(keys, event, command) !== null;

// client-only: reads a key event.
/** True when `event` types the key `keys` names, wherever it sits on this keyboard. Such a shortcut wins over one matched by place. */
export const matchLabel = (keys: string, event: KeyLike, command = isCommandPlatform()): boolean => pressed(keys, event, command) === "label";

const canonical = (keys: string, command: boolean) => {
    const c = parse(keys, command);
    return `${+c.ctrl}${+c.meta}${+c.alt}${+c.shift}${c.key}`;
};

/** True when two shortcuts press the same keys: "mod+k" and "ctrl+k" off a Mac. */
export const sameShortcut = (a: string, b: string, command = isCommandPlatform()) => canonical(a, command) === canonical(b, command);

type ModLike = Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** The modifiers held, as shortcut parts: the primary one as "mod", so a binding works on both platforms. */
export function modifiersOf(event: ModLike, command = isCommandPlatform()): string[] {
    const primary = command ? event.metaKey : event.ctrlKey;
    const other = command ? event.ctrlKey : event.metaKey;
    return [primary && "mod", other && (command ? "ctrl" : "meta"), event.altKey && "alt", event.shiftKey && "shift"].filter((m): m is string => !!m);
}

const BY_CODE = Object.fromEntries(Object.entries(CODES).map(([char, code]) => [code, char]));
const KEY_NAMES: Record<string, string> = {
    " ": "space", escape: "esc", arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right", "+": "plus",
};
const SKIP = new Set(["control", "meta", "alt", "shift", "altgraph", "capslock", "os", "fn", "dead", "process", "unidentified", "compose"]);

/**
 * A key press as a shortcut that `matchShortcut` and Kbd read back: "mod+shift+k", "alt+/", "?".
 * A letter or digit is the one the key is labelled with. Where it types something else, as with Option,
 * another script or a French digit row, its place on the keyboard names it. Null for a modifier alone, a dead key or IME input.
 */
export function shortcutOf(event: KeyLike, command = isCommandPlatform()): string | null {
    const raw = event.key ?? "";
    const lower = raw.toLowerCase();
    const place = /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1];
    // A symbol on a letter key, such as the comma on a French M, is a key of its own.
    const symbol = raw.length === 1 && raw <= "~" && !event.altKey && !/^Digit/.test(event.code);
    const letter = /^[a-z0-9]$/.test(lower) ? lower : symbol ? undefined : place;
    if ((!letter && (!raw || SKIP.has(lower))) || (event as KeyboardEvent).isComposing) return null;
    let key = letter?.toLowerCase();
    let shift = event.shiftKey;
    if (!key && raw.length > 1) key = KEY_NAMES[lower] ?? lower;
    // Option types another character, so the physical key names it.
    else if (!key && event.altKey) key = BY_CODE[event.code] ?? lower;
    else if (!key) {
        key = KEY_NAMES[raw] ?? lower;
        // A symbol Shift typed is its own key: "?", not "shift+/".
        if (raw !== " " && !/[a-z0-9]/.test(lower)) shift = false;
    }
    const { ctrlKey, metaKey, altKey } = event;
    return [...modifiersOf({ ctrlKey, metaKey, altKey, shiftKey: shift }, command), key].join("+");
}

/** True when keys pressed on `target` type text: a text field, select or contenteditable. */
export const isTyping = (target: EventTarget | null) =>
    isHTMLElement(target) &&
    (target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        (isTag(target, "input") && !NOT_TYPED.has(target.type)) ||
        target.closest("[contenteditable]:not([contenteditable='false'])") !== null);

let entries: Entry[] = [];
let listed: ShortcutInfo[] = [];
let taken: ShortcutInfo[] = [];
let lastId = 0;
const watchers = new Set<() => void>();

// One listener per window with shortcuts, normally one.
const listeners = new Map<Window, (event: KeyboardEvent) => void>();

function onKey(event: KeyboardEvent, view: Window) {
    if (event.defaultPrevented || event.isComposing || event.repeat) return;
    const typing = isTyping(eventTarget(event));
    const modal = view.document.querySelector("[aria-modal='true']") !== null;
    const command = isCommandPlatform();
    const reached = entries.filter(({ view: at, options }) => at === view && (!typing || options.allowInInputs) && (!modal || options.overModal));
    // The key's label first, over all of them: Ctrl+Z on a German keyboard sits where Y is on an American one.
    for (const by of ["label", "place"]) {
        // Newest first: a panel's shortcut wins over the page's for the same keys.
        for (let i = reached.length - 1; i >= 0; i--) {
            const { keys, options, latest } = reached[i];
            if (pressed(keys, event, command) !== by || latest.current.when?.(event) === false) continue;
            if (options.preventDefault !== false) event.preventDefault();
            latest.current.handler(event);
            return;
        }
    }
}

function write(next: Entry[]) {
    const views = new Set(next.map((e) => e.view));
    for (const view of views) {
        if (listeners.has(view)) continue;
        const listen = (event: KeyboardEvent) => onKey(event, view);
        listeners.set(view, listen);
        view.addEventListener("keydown", listen);
    }
    for (const [view, listen] of listeners) {
        if (views.has(view)) continue;
        listeners.delete(view);
        view.removeEventListener("keydown", listen);
    }
    entries = next;
    // Each set of keys once, as the newest registration for them: the one that fires.
    const command = isCommandPlatform();
    const newest = (all: Entry[]) => {
        const seen = new Set<string>();
        return all
            .slice()
            .reverse()
            .filter((e) => {
                const id = canonical(e.keys, command);
                return !seen.has(id) && seen.add(id);
            })
            .reverse();
    };
    const info = ({ keys, label, group }: Entry): ShortcutInfo => ({ keys, label, group });
    taken = newest(entries).map(info);
    // One left out, such as a hotkey with nothing to reach right now, hides no other.
    listed = newest(entries.filter((e) => e.options.listed !== false)).filter((e) => e.label !== "").map(info);
    watchers.forEach((w) => w());
}

const subscribe = (watcher: () => void) => {
    watchers.add(watcher);
    return () => {
        watchers.delete(watcher);
    };
};
const NONE: ShortcutInfo[] = [];

/** Every labelled shortcut registered and enabled right now, in the order they were first rendered. */
export function useShortcuts(): ShortcutInfo[] {
    return useSyncExternalStore(subscribe, () => listed, () => NONE);
}

/** Every shortcut that has its keys right now, also one without a label (`""`) or left out of the list. */
export function useTakenShortcuts(): ShortcutInfo[] {
    return useSyncExternalStore(subscribe, () => taken, () => NONE);
}

/**
 * Runs `handler` when `keys` ("mod+k", "shift+/", "?", "g") are pressed anywhere on the page,
 * and lists the shortcut for ShortcutHelp while mounted. Keys typed into a text field and keys
 * pressed under a modal are left alone unless the options say otherwise.
 */
export function useShortcut(keys: string, handler: (event: KeyboardEvent) => void, options: ShortcutOptions = {}): void {
    const { label = "", group, enabled = true, allowInInputs, overModal, preventDefault, listed: inList, when, near } = options;
    const { keyShortcuts } = useBeyondSettings();
    const [id] = useState(() => ++lastId);
    const doc = useOwnerDocument(near);
    const latest = useRef({ handler, when });
    useEffect(() => {
        latest.current = { handler, when };
    });
    const active = enabled && (keyShortcuts || !isCharacterKey(keys));

    useEffect(() => {
        if (!active) return;
        const entry: Entry = { id, view: ownerWindow(doc), keys, label, group, options: { allowInInputs, overModal, preventDefault, listed: inList }, latest };
        write([...entries.filter((e) => e.id !== id), entry].sort((a, b) => a.id - b.id));
        return () => write(entries.filter((e) => e.id !== id));
    }, [id, doc, active, keys, label, group, allowInInputs, overModal, preventDefault, inList]);
}

const noSubscribe = () => () => {};

// False when focus does not land on it: disabled, hidden by CSS, or behind a modal.
function land(el: HTMLElement | null | undefined): boolean {
    if (!el || inInert(el)) return false;
    el.focus();
    return activeElement(el) === el;
}

// Option on a Mac and AltGr type characters of their own, such as a Polish "ś".
const typesWithAlt = (event: KeyboardEvent, command: boolean) =>
    isTyping(eventTarget(event)) &&
    (event.key.length === 1 || event.key === "Dead") &&
    (event.getModifierState("AltGraph") || (command && event.altKey && !event.ctrlKey && !event.metaKey));

export type FocusShortcutOptions = Pick<ShortcutOptions, "label" | "group" | "enabled" | "listed"> & {
    /** What takes focus, when that is not `near` itself. Null leaves the keys to the page. */
    find?: () => HTMLElement | null | undefined;
};

/**
 * A shortcut that moves focus to `near`, also from a text field unless the key types a character there.
 * Returns the keys in aria-keyshortcuts form while they work, for the element to name.
 */
export function useFocusShortcut(keys: string | null | undefined, near: RefObject<HTMLElement | null>, { find = () => near.current, enabled = true, ...options }: FocusShortcutOptions = {}): string | undefined {
    const { keyShortcuts } = useBeyondSettings();
    const command = useSyncExternalStore(noSubscribe, isCommandPlatform, () => false);
    const types = isCharacterKey(keys ?? "");
    const on = enabled && !!keys && (keyShortcuts || !types);
    // Over a modal too: what is behind one is inert, what sits in or above it is not.
    // The focus moves in `when`: where it does not land, the keys go to the next one.
    useShortcut(keys ?? "", () => {}, { ...options, near, enabled: on, allowInInputs: !types, overModal: true, when: (event) => !typesWithAlt(event, command) && land(find()) });
    return on ? ariaKeys(keys, command) : undefined;
}
