"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { activeElement, eventTarget, focusLost, ownerDocument, ownerRoot } from "../../dom";
import { announce } from "../../state/announce";
import { isPromise, STATUS_DWELL, type Status } from "../../state/status";
import { useStableHandler } from "../../utils";
import type { MenuItem } from "./DropdownMenu";

type Close = (refocus: boolean, selected?: boolean) => void;

type MenuWorkOptions = {
    uid: string;
    near: RefObject<HTMLElement | null>;
    /** Whether the menu is open on its own, apart from a row that works. */
    open: boolean;
    /** What takes focus when the menu closes. */
    opener: () => HTMLElement | null;
    /** Start of the keys of the menu in view, for an owner of several menus. */
    scope?: string;
    close: Close;
    successLabel?: string;
    errorLabel?: string;
};

const running = (marks: ReadonlyMap<string, Status>) => new Map([...marks].filter(([, status]) => status === "loading"));

export type MenuWork = Pick<ReturnType<typeof useMenuWork>, "statusOf" | "run" | "holding" | "inView" | "errorLabel">;

/**
 * What the rows of a menu are doing, for the component that owns the menu, so it outlasts the panel.
 * A pick closes the menu first, as for any row, and then runs the action. When that returns a promise the menu
 * is `held` in view until it settles, although for the app it is closed already.
 */
export function useMenuWork({ uid, near, open, opener, scope = "", close, successLabel = "Done", errorLabel = "Did not work, try again" }: MenuWorkOptions) {
    const [marks, setMarks] = useState<ReadonlyMap<string, Status>>(new Map());
    const [held, setHeld] = useState(false);
    const now = useRef({ marks, held, open });
    useLayoutEffect(() => {
        now.current = { marks, held, open };
    });
    // Read at the pick, so a second one before the next render is blocked too.
    const busy = useRef(new Set<string>());
    // Another round is another menu, such as a context menu opened on another file: what still runs is only announced.
    const round = useRef(0);
    const picking = useRef(false);
    const closeNow = useStableHandler(close);
    // Opened again, also by the app itself: only what still runs is kept.
    const [wasOpen, setWasOpen] = useState(open);
    if (wasOpen !== open) {
        setWasOpen(open);
        if (open) {
            setHeld(false);
            setMarks(running(marks));
        }
    }

    const hold = useCallback((on: boolean) => {
        now.current.held = on;
        setHeld(on);
    }, []);
    // Written to the ref as well, so two rows that settle in one go see each other.
    const put = useCallback((next: ReadonlyMap<string, Status>) => {
        now.current.marks = next;
        setMarks(next);
    }, []);
    const mark = useCallback((key: string, status: Status) => {
        const next = new Map(now.current.marks);
        if (status === "idle") next.delete(key);
        else next.set(key, status);
        put(next);
    }, [put]);

    const inView = useCallback(() => now.current.open || now.current.held, []);

    /** Before an open. `another` forgets what the rows were doing, otherwise only what still runs is kept. */
    const begin = (another = false) => {
        hold(false);
        if (another) {
            round.current++;
            busy.current.clear();
        }
        put(another ? new Map() : running(now.current.marks));
    };

    const settle = useStableHandler((key: string, item: MenuItem, el: HTMLElement, at: number, status: "success" | "error") => {
        const message = status === "success" ? item.successLabel ?? successLabel : item.errorLabel ?? errorLabel;
        if (message) announce(message, "polite", el);
        if (at !== round.current) return;
        busy.current.delete(key);
        const { held: holding, open: shown, marks: all } = now.current;
        const inView = (holding || shown) && key.startsWith(scope);
        const others = [...all].some(([other, state]) => other !== key && other.startsWith(scope) && state !== "success");
        if (status === "success" && !item.keepOpen && holding && inView && !others) {
            mark(key, "idle");
            return closeNow(focusLost(el) || !!activeElement(near.current)?.closest(`[data-bey-menu="${uid}"]`));
        }
        // Nobody sees it, or the row's own check says it already.
        if (!inView || (status === "success" && item.checked !== undefined)) return mark(key, "idle");
        mark(key, status);
        if (status === "success") window.setTimeout(() => now.current.marks.get(key) === "success" && mark(key, "idle"), STATUS_DWELL.success);
    });

    const run = (key: string, item: MenuItem, el: HTMLElement) => {
        if (busy.current.has(key)) return;
        // Closed first, so an action that moves focus (a dialog) keeps it.
        picking.current = true;
        try {
            if (!item.keepOpen) close(true, true);
        } finally {
            picking.current = false;
        }
        const panel = el.closest<HTMLElement>("[data-bey-menu]"), root = ownerRoot(el);
        const result = item.onSelect?.();
        if (!isPromise(result)) return;
        const at = round.current;
        busy.current.add(key);
        mark(key, "loading");
        result.then(() => settle(key, item, el, at, "success"), () => settle(key, item, el, at, "error"));
        if (item.keepOpen) return;
        hold(true);
        // A tick later, so a dialog the action opens still sees the trigger as the place to give focus back to.
        window.setTimeout(() => {
            if (!now.current.held) return;
            const mine = `[data-bey-menu="${uid}"]`;
            // The row may have turned into another one meanwhile.
            const to = [el, panel].find((node) => node?.isConnected) ?? root.querySelector<HTMLElement>(mine);
            const focused = activeElement(to);
            if (focused === opener() || focused?.closest(mine) || focusLost(to)) to?.focus({ preventScroll: true });
            else closeNow(false);
        });
    };

    // The action took focus elsewhere while its row works, such as into a dialog that asks first: the menu makes room.
    useEffect(() => {
        if (!held) return;
        const moved = (event: FocusEvent) => {
            if (now.current.held && !picking.current && !eventTarget(event)?.closest(`[data-bey-menu="${uid}"]`)) closeNow(false);
        };
        // Focus that moves inside one shadow root is only heard there. In a plain page the two are the same.
        const at = [ownerDocument(near.current), ownerRoot(near.current)];
        at.forEach((node) => node.addEventListener("focusin", moved as EventListener));
        return () => at.forEach((node) => node.removeEventListener("focusin", moved as EventListener));
    }, [held, uid, near, closeNow]);

    return {
        held,
        /** Read in handlers and timers, where `held` may be old. */
        holding: () => now.current.held,
        inView,
        begin,
        /** The menu was closed by hand: what runs goes on, and is announced when it is done. */
        release: () => hold(false),
        statusOf: (key: string, item: MenuItem): Status => item.status ?? marks.get(key) ?? "idle",
        run,
        errorLabel,
    };
}
