"use client";

import { useCallback, useEffect, useId, useRef, type RefObject } from "react";

import { announce } from "../../state/announce";
import { useStableHandler } from "../../utils";
import { getToasts, hasHost, toast } from "./toastQueue";

/**
 * An Undo toast for a control's own changes. `show` replaces the toast of the change before and comes to the front, so
 * Undo always means the newest one. `hide` takes it away, for a change that failed or a value that is no longer the one
 * it was for. `update` corrects its words while it is there, such as when only a part went through. It also goes while `on` is false (the control cannot undo then) and with the control itself.
 * Without a ToastHost the message is only announced, in the document `near` is in.
 */
export function useUndoToast(on: boolean, near?: RefObject<HTMLElement | null>) {
    const key = `undo${useId()}`;
    const mounted = useRef(false);
    const hide = useCallback(() => {
        const own = getToasts().find((t) => t.key === key);
        if (own) toast.dismiss(own.id);
    }, [key]);
    const update = useCallback((message: string) => {
        const own = getToasts().find((t) => t.key === key);
        if (own && own.message !== message) toast.update(own.id, { message });
    }, [key]);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            hide();
        };
    }, [hide]);
    useEffect(() => {
        if (!on) hide();
    }, [on, hide]);
    const show = useStableHandler((message: string, undoLabel: string, undo: () => void) => {
        // A save can settle after the control has gone.
        if (!mounted.current) return;
        // Behind another toast it would be replaced there, unseen.
        if (getToasts()[0]?.key !== key) hide();
        toast.info(message, { key, actionLabel: undoLabel, action: undo });
        if (!hasHost()) announce(message, "polite", near?.current);
    });
    return { show, hide, update };
}
