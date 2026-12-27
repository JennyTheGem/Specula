"use client";

import {
    cloneElement,
    isValidElement,
    useCallback,
    useEffect,
    useId,
    useRef,
    useState,
    useSyncExternalStore,
    type CSSProperties,
    type KeyboardEvent,
    type MouseEvent,
    type PointerEvent,
    type ReactElement,
    type Ref,
} from "react";

import { AnimatePresence } from "../../animate/motion";
import { activeElement, byId, eventTarget, focusBack, isElement, ownerDocument } from "../../dom";
import { useClickOutside } from "../../events/useClickOutside";
import { LIFT_EVENT, useLongPress } from "../../gesture/useLongPress";
import Portal from "../../overlay/Portal";
import { pointRect, type Box } from "../../position/popoverPosition";
import { haptic, mergeRef, useStableHandler } from "../../utils";
import { dragToSelect } from "../../overlay/dragToSelect";
import { menuPanels, menuRows, MenuPanel, type MenuEntry } from "../dropdownMenu/DropdownMenu";
import { useMenuWork } from "../dropdownMenu/useMenuWork";
import "./contextMenu.css";

export type ContextMenuProps = {
    /** The same rows as DropdownMenu: labels, dividers, submenus, check rows, shortcut hints and the danger tone. A function gets
     *  the element the menu opened on, so one region serves every row in a list. Held open by the prop, it gets the region. */
    items: MenuEntry[] | ((target: Element) => MenuEntry[]);
    /** The region: one element that takes pointer, key and context menu handlers. It, or a row in it, has to take focus for the keyboard to reach the menu. */
    children: ReactElement;
    /** Controlled open state. Held open by the prop, it hangs under the region and never takes focus. */
    open?: boolean;
    /** Called when a right click, a long press, a key or a press outside opens or closes it. */
    onOpenChange?: (open: boolean) => void;
    /** The browser's own menu shows instead, and no key or hold opens this one. */
    disabled?: boolean;
    /** Names the menu. */
    label?: string;
    /** The row shown when there are no items. */
    emptyLabel?: string;
    /** Announced when a row's async onSelect settles. A row can bring its own. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when a row's async onSelect fails. An empty string stays silent. */
    errorLabel?: string;
    /** Reach the menu panel. */
    className?: string;
    style?: CSSProperties;
};

type Handler<E> = ((event: E) => void) | undefined;

type RegionProps = {
    ref?: Ref<HTMLElement>;
    id?: string;
    onContextMenu?: Handler<MouseEvent<HTMLElement>>;
    onKeyDown?: Handler<KeyboardEvent<HTMLElement>>;
    onPointerDown?: Handler<PointerEvent<HTMLElement>>;
    onPointerMove?: Handler<PointerEvent<HTMLElement>>;
    onPointerUp?: Handler<PointerEvent<HTMLElement>>;
    onPointerCancel?: Handler<PointerEvent<HTMLElement>>;
    onPointerLeave?: Handler<PointerEvent<HTMLElement>>;
    onClickCapture?: Handler<MouseEvent<HTMLElement>>;
};

type Anchor = { getBoundingClientRect(): Box };
type Opened = { n: number; focus: "first" | "menu" | null; anchor: Anchor; offset: number; target: Element };
type Point = { x: number; y: number };

const noSubscribe = () => () => {};

const chain = <E,>(own: Handler<E>, ours: Handler<E>): Handler<E> =>
    ours ? (event) => { own?.(event); ours(event); } : own;

// A portal inside the region (a dialog, another menu) bubbles its events here through React. They are not the region's.
const inRegion = (event: { currentTarget: Element; target: EventTarget }) => event.currentTarget.contains(event.target as Node);

// Rides on the element it opened on, so the menu scrolls with it, and keeps its last place once that element is gone.
function follow(el: Element, point?: Point): Anchor {
    const start = el.getBoundingClientRect();
    const dx = point ? point.x - start.left : 0;
    const dy = point ? point.y - start.top : 0;
    let last: Box = start;
    return {
        getBoundingClientRect: () => {
            if (el.isConnected) {
                const r = el.getBoundingClientRect();
                last = point ? pointRect(r.left + dx, r.top + dy) : r;
            }
            return last;
        },
    };
}

export default function ContextMenu({
    items,
    children,
    open,
    onOpenChange,
    disabled = false,
    label = "Actions",
    emptyLabel = "No actions",
    successLabel,
    errorLabel,
    className,
    style,
}: ContextMenuProps) {
    // By hand: shown on another target while open, it reports that open too, which useControllableState would drop.
    const [shown, setShown] = useState(false);
    const isOpen = open ?? shown;
    const uid = useId();
    // Tells which document the region is in. The region itself is found by id.
    const near = useRef<HTMLElement | null>(null);
    const work = useMenuWork({ uid, near, open: isOpen, opener: () => returnTo.current, close: (refocus) => close(refocus), successLabel, errorLabel });
    const visible = isOpen || work.held;
    // Kept until the close animation ends, so the portal outlives `visible`.
    const [mounted, setMounted] = useState(false);
    if (visible && !mounted) setMounted(true);
    const [opened, setOpened] = useState<Opened | null>(null);
    const count = useRef(0);
    const panel = useRef<HTMLDivElement>(null);
    const returnTo = useRef<HTMLElement | null>(null);
    const pressAt = useRef<Point & { target: Element; touch: boolean }>(null);
    const props = (isValidElement(children) ? children.props : {}) as RegionProps;
    const regionId = props.id ?? `${uid}region`;
    const region = () => byId(regionId, near.current);
    const childRef = props.ref;

    const setOpen = (next: boolean) => {
        if (!next) {
            work.release();
            // Closed for the app already, only its row kept it in view.
            if (!isOpen) return;
            setOpened((o) => o && { ...o, focus: null });
        } else work.begin(true);
        setShown(next);
        onOpenChange?.(next);
    };

    // A new panel for every open, so a second one elsewhere moves it.
    const show = (from: Element, focus: "first" | "menu", point?: Point) => {
        const active = activeElement(from);
        const el = region();
        returnTo.current = el?.contains(active) ? active : el;
        setOpened({ n: ++count.current, focus, anchor: follow(from, point), offset: point ? 0 : 4, target: from });
        setOpen(true);
    };

    const close = (refocus: boolean) => {
        setOpen(false);
        if (refocus) focusBack(returnTo.current, menuPanels(uid));
    };

    const hold = useLongPress(disabled ? undefined : () => {
        const p = pressAt.current;
        if (!p) return;
        if (p.touch) haptic();
        show(p.target, "menu", p);
    });

    // The press goes on as a drag of an item in the region: no menu over it.
    const lifted = useStableHandler(() => {
        hold?.onPointerCancel();
        if (isOpen) close(!!panel.current?.contains(activeElement(near.current)));
    });
    const setNear = useCallback((node: HTMLElement | null) => {
        near.current?.removeEventListener(LIFT_EVENT, lifted);
        mergeRef(near, childRef)(node);
        // A component may hand out a handle instead of its element.
        if (!isElement(node)) near.current = null;
        near.current?.addEventListener(LIFT_EVENT, lifted);
    }, [childRef, lifted]);

    // Held open by the prop with no press, a function of items reads the region. The store renders again once it exists.
    const held = useSyncExternalStore(noSubscribe, () => (!opened && typeof items === "function" ? region() : null), () => null);

    // Spread on the root menu, so a press in it or a submenu counts as inside.
    const outside = useClickOutside(panel, () => setOpen(false), visible);

    useEffect(() => {
        if (!visible) return;
        // The browser's own menu never opens over this one, from a right click or the menu key.
        const context = (event: globalThis.MouseEvent) => {
            if (eventTarget(event)?.closest?.(`[data-bey-menu="${uid}"]`)) event.preventDefault();
        };
        const doc = ownerDocument(near.current);
        doc.addEventListener("contextmenu", context);
        return () => doc.removeEventListener("contextmenu", context);
    }, [visible, uid]);

    if (!isValidElement(children)) return children;

    // Built only while shown: a closed menu never calls the app with a target that may be gone.
    const target = opened?.target ?? held;
    const entries = typeof items !== "function" ? items : visible && target ? items(target) : [];

    // The handlers touch refs only when events fire; the rule cannot see into cloneElement.
    // eslint-disable-next-line react-hooks/refs
    const cloned = cloneElement(children as ReactElement<Record<string, unknown>>, {
        ref: setNear,
        id: regionId,
        "data-bey-context": disabled ? undefined : "",
        onPointerDown: (event: PointerEvent<HTMLElement>) => {
            props.onPointerDown?.(event);
            // Only the innermost region holds, and only for its own primary pointer.
            if (event.defaultPrevented || !event.isPrimary || (event.target as Element).closest("[data-bey-context]") !== event.currentTarget) return;
            pressAt.current = { target: event.target as Element, x: event.clientX, y: event.clientY, touch: event.pointerType === "touch" };
            hold?.onPointerDown(event);
        },
        onPointerMove: chain(props.onPointerMove, hold?.onPointerMove),
        onPointerUp: chain(props.onPointerUp, hold?.onPointerUp),
        onPointerCancel: chain(props.onPointerCancel, hold?.onPointerCancel),
        onPointerLeave: chain(props.onPointerLeave, hold?.onPointerLeave),
        onClickCapture: chain(props.onClickCapture, hold?.onClickCapture),
        onContextMenu: (event: MouseEvent<HTMLElement>) => {
            props.onContextMenu?.(event);
            // A touch hold fires this too; the hold opens the menu instead.
            hold?.onContextMenu(event);
            if (disabled || event.defaultPrevented || !inRegion(event)) return;
            event.preventDefault();
            show(event.target as Element, "menu", { x: event.clientX, y: event.clientY });
            // Opened on the press, as on macOS and Linux: drag onto a row and release to pick it.
            if (event.buttons) dragToSelect(event, menuRows(uid));
        },
        onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
            props.onKeyDown?.(event);
            if (disabled || event.defaultPrevented || !inRegion(event) || !(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))) return;
            event.preventDefault();
            show(event.target as Element, "first");
        },
    });

    return (
        <>
            {cloned}
            {mounted && (
                <Portal near={near}>
                    <AnimatePresence onExitComplete={() => { if (!visible) setMounted(false); }}>
                        {visible && (
                            <MenuPanel
                                key={opened?.n ?? 0}
                                ref={panel}
                                id={`${uid}menu${opened?.n ?? 0}`}
                                uid={uid}
                                entries={entries}
                                depth={0}
                                anchor={() => opened?.anchor ?? region()}
                                side="bottom"
                                align="start"
                                offset={opened?.offset ?? 4}
                                slides
                                focus={opened?.focus ?? null}
                                focusKey={opened?.n ?? 0}
                                label={label}
                                emptyLabel={emptyLabel}
                                work={work}
                                opener={() => returnTo.current}
                                closeAll={close}
                                closeSelf={() => close(true)}
                                onPointerDownCapture={outside.onPointerDownCapture}
                                className={className}
                                style={style}
                            />
                        )}
                    </AnimatePresence>
                </Portal>
            )}
        </>
    );
}
