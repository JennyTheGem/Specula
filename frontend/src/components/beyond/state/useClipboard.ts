"use client";

import type { RefObject } from "react";

import { copyText, useStableHandler } from "../utils";
import { useStatus, type Status } from "./status";

export interface ClipboardOptions {
    /** Announced once the text landed. An empty string stays quiet. */
    successLabel?: string;
    /** Announced when the copy failed. An empty string stays quiet. */
    errorLabel?: string;
    /** Externally driven status, wins over the copy's own. */
    status?: Status;
    /** The text landed on the clipboard. */
    onCopy?: (text: string) => void;
    /** The copy failed, with the reason. */
    onError?: (error: unknown) => void;
    /** The control that copies, so the outcome is announced in the window it is in. */
    near?: RefObject<Element | null>;
}

export interface Clipboard {
    /** Copies the text, a function is read now. Resolves true once it landed, false on a failure; never rejects. */
    copy: (text: string | (() => string)) => Promise<boolean>;
    /** loading while it copies, then success or error for a dwell, then idle. */
    status: Status;
    /** True while the success dwells. */
    copied: boolean;
}

/** Copy to the clipboard with a copied state that resets on its own, announced like every other outcome. */
export function useClipboard({
    successLabel = "Copied",
    errorLabel = "Could not copy, check clipboard access and try again",
    status: controlled,
    onCopy,
    onError,
    near,
}: ClipboardOptions = {}): Clipboard {
    const { status, observe } = useStatus(controlled, { success: successLabel, error: errorLabel }, near);
    // Read when the write settles, so a callback swapped while it ran is the one called.
    const copied = useStableHandler((text: string) => onCopy?.(text));
    const failed = useStableHandler((error: unknown) => onError?.(error));

    const copy = useStableHandler((value: string | (() => string)) => {
        const run = (async () => {
            const text = typeof value === "function" ? value() : value;
            await copyText(text, near?.current);
            return text;
        })();
        observe(run);
        return run.then(
            (text) => {
                copied(text);
                return true;
            },
            (error: unknown) => {
                failed(error);
                return false;
            },
        );
    });

    return { copy, status, copied: status === "success" };
}
