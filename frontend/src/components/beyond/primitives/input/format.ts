"use client";

import { useEffect, useRef, useState, type ChangeEvent, type RefObject } from "react";

import { activeElement } from "../../dom";
import { useFormReset } from "../../utils";

export type Formatter = {
    /** Turns any typed or pasted text into its formatted form. */
    format: (text: string) => string;
    /** The characters that carry the value. Everything else is a separator the caret steps over. */
    keep: (char: string) => boolean;
};

const kept = (text: string, keep: Formatter["keep"]) => [...text].filter(keep).length;

/** Formats the text and puts the caret after the same number of kept characters as before. */
export function reformat(text: string, caret: number, { format, keep }: Formatter) {
    const before = kept(text.slice(0, caret), keep);
    const out = format(text);
    let at = 0;
    for (let seen = 0; at < out.length && seen < before; at++) if (keep(out[at])) seen++;
    return { text: out, caret: at };
}

/** Deleting only a separator would change nothing, so the kept character beyond it goes too. */
export function skipSeparator(text: string, caret: number, forward: boolean, keep: Formatter["keep"]) {
    let at = forward ? caret : caret - 1;
    while (at >= 0 && at < text.length && !keep(text[at])) at += forward ? 1 : -1;
    if (at < 0 || at >= text.length) return { text, caret };
    return { text: text.slice(0, at) + text.slice(at + 1), caret: forward ? caret : at };
}

type Options<V> = Formatter & {
    /** Formatted text to the value. */
    read: (text: string) => V;
    /** The value to its text, for a value set from outside, a reset and on blur. */
    write: (value: V) => string;
    /** The value to keep on blur, such as one clamped into range. Reported when it differs. */
    settle?: (value: V) => V;
    value?: V;
    defaultValue: V;
    onValueChange?: (value: V) => void;
    /** Changes when `write` and `read` do, such as with the locale: the text is then written again. */
    formatKey?: string;
};

/**
 * Formats an input while typing and keeps the caret in place. Returns the value and the
 * props for the Input. Controlled when `value` is given.
 */
export function useFormatted<V>({ format, keep, read, write, settle, value: valueProp, defaultValue, onValueChange, formatKey }: Options<V>) {
    const own = useRef<HTMLInputElement>(null);
    const controlled = valueProp !== undefined;
    const [text, setOnlyText] = useState(() => write(controlled ? valueProp : defaultValue));
    // What the text read as when it was written. Only its own format can read it: 1.234,5 is 1.2345 to the next.
    const [held, setHeld] = useState(() => read(text));
    const setText = (next: string) => {
        setOnlyText(next);
        setHeld(read(next));
    };
    const [style, setStyle] = useState(formatKey);
    const restyled = style !== formatKey;
    if (restyled) {
        setStyle(formatKey);
        setText(write(controlled ? valueProp : held));
    }
    const value = controlled ? valueProp : restyled ? held : read(text);

    // A value from outside replaces the text, unless it is what the text already reads as.
    const [seen, setSeen] = useState(valueProp);
    if (controlled && !Object.is(valueProp, seen)) {
        setSeen(valueProp);
        if (!Object.is(read(text), valueProp)) setText(write(valueProp));
    }

    const onChange = (event: ChangeEvent<HTMLInputElement>) => {
        const el = event.currentTarget;
        const kind = (event.nativeEvent as InputEvent).inputType ?? "";
        let next = { text: el.value, caret: el.selectionStart ?? el.value.length };
        // Only a separator was deleted when nothing kept and nothing of the value changed (a sign is not kept but is value).
        if (kind.startsWith("delete") && next.text.length < text.length && kept(next.text, keep) === kept(text, keep) && Object.is(read(next.text), read(text))) {
            next = skipSeparator(next.text, next.caret, kind === "deleteContentForward", keep);
        }
        next = reformat(next.text, next.caret, { format, keep });
        // Written here, so React finds the value already in place and leaves the caret alone.
        el.value = next.text;
        if (activeElement(el) === el) el.setSelectionRange(next.caret, next.caret);
        setText(next.text);
        const nextValue = read(next.text);
        if (!Object.is(nextValue, read(text))) onValueChange?.(nextValue);
    };

    const onBlur = () => {
        const next = settle ? settle(value) : value;
        setText(write(next));
        if (!Object.is(next, value)) onValueChange?.(next);
    };

    useFormReset(own, () => {
        if (!controlled) setText(write(defaultValue));
    });

    return { value, ref: own, text, onChange, onBlur };
}

/**
 * Puts `message` on the input as its custom validity, so the form will not submit and the
 * browser and Error Summary read it. Shown as invalid only once the user leaves an edited
 * field or a submit finds it, then live, so a first number typed is never flagged midway.
 */
export function useValidity(input: RefObject<HTMLInputElement | null>, message: string) {
    const [shown, setShown] = useState(false);
    const edited = useRef(false);
    useEffect(() => {
        input.current?.setCustomValidity(message);
    });
    useFormReset(input, () => {
        edited.current = false;
        setShown(false);
    });
    return {
        invalid: shown && message !== "",
        onEdit: () => {
            edited.current = true;
        },
        onBlur: () => {
            if (edited.current) setShown(true);
        },
        onInvalid: () => setShown(true),
    };
}
