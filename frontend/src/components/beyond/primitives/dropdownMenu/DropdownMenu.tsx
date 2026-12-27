"use client";

import {
    cloneElement,
    Fragment,
    isValidElement,
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type KeyboardEvent,
    type MouseEvent,
    type PointerEvent,
    type ReactElement,
    type ReactNode,
    type Ref,
    type RefObject,
} from "react";

import { AnimatePresence, motion } from "../../animate/motion";
import { POPOVER_SCALE, useSprings } from "../../animate/springs";
import { activeElement, byId, focusBack, focusLost, isElement, ownerDocument, ownerRoot, ownerWindow } from "../../dom";
import { renderIcon } from "../../icon/renderIcon";
import { AlertGlyph, CheckGlyph, ChevronGlyph } from "../../icon/statusGlyphs";
import { useClickOutside } from "../../events/useClickOutside";
import { nextRow, typeahead, typeBuffer } from "../../keys/listKeys";
import { dragToSelect } from "../../overlay/dragToSelect";
import Portal from "../../overlay/Portal";
import { inTriangle, safeTriangle, type Point } from "../../overlay/safeTriangle";
import { followAnchor, placeAt } from "../../position/followAnchor";
import { pointRect, type Align, type Box, type PlaceSide } from "../../position/popoverPosition";
import type { Status } from "../../state/status";
import { useControllableState } from "../../state/useControllableState";
import { useMenuWork, type MenuWork } from "./useMenuWork";
import { openedBy } from "../../overlay/focusOrigin";
import { cx, mergeRef } from "../../utils";
import "./dropdownMenu.css";

// Time to cross from a row onto its submenu before the submenu closes. Restarts while the pointer moves inside the safe triangle.
const CLOSE_DELAY = 220;

export type MenuItem = {
    type?: "item";
    id: string;
    /** The row's text, and what typeahead matches. */
    label: string;
    /** Drawn in place of label, for a rich row. Keep its text starting with label, so typeahead still finds it. */
    content?: ReactNode;
    /** At the trailing edge, before the shortcut: a badge or a count. Read as part of the row. */
    trailing?: ReactNode;
    /** An icon name resolved through the registry, or any node. */
    icon?: ReactNode;
    /** A key hint at the trailing edge. Hidden on touch, and not part of the name. */
    shortcut?: string;
    tone?: "danger";
    disabled?: boolean;
    /** Makes the row a menuitemcheckbox, or with radio a menuitemradio. A row with an icon keeps it and shows the check at its end. */
    checked?: boolean;
    /** With checked: one of a set where one is picked. Group the set under a label. Every open scrolls the checked one into view, and opening from the keyboard focuses it. */
    radio?: boolean;
    /** Stay open after selecting, for rows flipped several in a row. */
    keepOpen?: boolean;
    /** Return a promise and the menu stays open with this row loading. It closes once that is done, and stays open with the row marked when it fails. */
    onSelect?: () => unknown;
    /** Externally driven status. An async onSelect drives this on its own. */
    status?: Status;
    /** Announced when an async onSelect settles. Default: the menu's. */
    successLabel?: string;
    errorLabel?: string;
    /** A submenu. */
    items?: MenuEntry[];
};
/** Names the rows after it, up to the next divider or label. */
export type MenuLabel = { type: "label"; id: string; label: string };
export type MenuDivider = { type: "divider"; id: string };
export type MenuEntry = MenuItem | MenuLabel | MenuDivider;

export type DropdownMenuProps = {
    /** Rows, labels and dividers. A label names the rows under it as a group. */
    items: MenuEntry[];
    /** The trigger: one element that takes an id and click and key handlers. */
    children: ReactElement;
    /** Controlled. Held open by the prop, it never takes focus. */
    open?: boolean;
    /** Called when the trigger, a key or a press outside asks to open or close. */
    onOpenChange?: (open: boolean) => void;
    /** Place the menu against this element instead of the trigger. */
    anchor?: RefObject<HTMLElement | null>;
    /** The preferred side. Flips when the other side has more room. inline-end is right in LTR and left in RTL, where submenus open. */
    side?: PlaceSide;
    /** Where along the chosen side the menu lines up. Start is the leading edge, so the right one in RTL. */
    align?: Align;
    /** Gap to the anchor in px. */
    offset?: number;
    /** Names the menu. By default the trigger names it. */
    label?: string;
    /** The row shown when there are no items. */
    emptyLabel?: string;
    /** Announced when a row's async onSelect settles. A row can bring its own. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when a row's async onSelect fails. An empty string stays silent. */
    errorLabel?: string;
    /** Caps the panel's height: a number in pixels, or a CSS length. It never grows past the room on screen either way. */
    maxHeight?: number | string;
    /**
     * False leaves focus where a selected row's action puts it, instead of on the trigger. An action that moves it nowhere, Escape and Tab still return it.
     * "never" never refocuses the trigger, for a trigger that goes away or an app that places focus itself: it must, or focus falls to the page.
     */
    returnFocus?: boolean | "never";
    /** Reach the menu panel. */
    className?: string;
    style?: CSSProperties;
};

type Focus = "first" | "last" | "menu" | null;

type TriggerProps = {
    ref?: Ref<HTMLElement>;
    id?: string;
    onClick?: (event: MouseEvent<HTMLElement>) => void;
    onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
    onPointerDown?: (event: PointerEvent<HTMLElement>) => void;
    onPointerDownCapture?: (event: PointerEvent<HTMLElement>) => void;
    onMouseDown?: (event: MouseEvent<HTMLElement>) => void;
};

const isItem = (entry: MenuEntry): entry is MenuItem => entry.type === undefined || entry.type === "item";
// A trigger that is off or working never opens on a press or an arrow key. Its click is its own to block.
const inert = (el: Element) => el.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');

/** The chevron the trigger of a menu can show. Points down, rotate it for a submenu. */
export const MenuChevron = ChevronGlyph;

/** The panels of menu `uid`, for focusBack. */
export const menuPanels = (uid: string) => `[data-bey-menu="${uid}"]`;

/** The rows of menu `uid`, for dragToSelect. */
export const menuRows = (uid: string) => `${menuPanels(uid)} [data-bey-row]`;

export default function DropdownMenu({
    items,
    children,
    open,
    onOpenChange,
    anchor,
    side = "bottom",
    align = "start",
    offset = 4,
    label,
    emptyLabel = "No actions",
    successLabel,
    errorLabel,
    maxHeight,
    returnFocus = true,
    className,
    style,
}: DropdownMenuProps) {
    const [isOpen, setVisible] = useControllableState({ value: open, defaultValue: false, onChange: onOpenChange });
    const uid = useId();
    // Tells which document the trigger is in. The trigger itself is found by id.
    const near = useRef<HTMLElement | null>(null);
    const work = useMenuWork({ uid, near, open: isOpen, opener: () => opener(), close: (refocus, selected) => closeAll(refocus, selected), successLabel, errorLabel });
    const visible = isOpen || work.held;
    // Kept until the close animation ends, so the portal outlives `visible`.
    const [mounted, setMounted] = useState(false);
    if (visible && !mounted) setMounted(true);
    // Only an open the user asked for moves focus, so a menu held open by `open` never steals it.
    // Counted, so a reopen during the close animation, which keeps the same panel, still moves focus.
    const [focusAt, setFocusAt] = useState<{ at: Focus; n: number }>({ at: null, n: 0 });
    // What the last mouse or pen press on the trigger did, so the click after it is not counted twice.
    const press = useRef<"open" | "close" | null>(null);
    const props = (isValidElement(children) ? children.props : {}) as TriggerProps;
    const triggerId = props.id ?? `${uid}trigger`;
    const menuId = `${uid}menu`;
    const trigger = () => byId(triggerId, near.current);
    // What takes focus: a linked Card hands the marks of a menu on to its button.
    const opener = () => {
        const el = trigger();
        return el?.hasAttribute("aria-haspopup") ? el : el?.querySelector<HTMLElement>("[aria-haspopup]:not([inert] *)") ?? el;
    };
    const childRef = props.ref;
    const setNear = useCallback((node: HTMLElement | null) => {
        mergeRef(near, childRef)(node);
        // A component may hand out a handle instead of its element.
        if (!isElement(node)) near.current = null;
    }, [childRef]);

    const setOpen = (next: boolean, focus: Focus = null) => {
        if (next) work.begin();
        else work.release();
        // Not counted on a close: a row that works keeps the same panel in view, where it was scrolled to.
        setFocusAt((f) => ({ at: next ? focus : null, n: next ? f.n + 1 : f.n }));
        setVisible(next);
    };

    const closeAll = (refocus: boolean, selected = false) => {
        setOpen(false);
        if (!refocus || returnFocus === "never") return;
        if (returnFocus || !selected) return focusBack(opener(), menuPanels(uid));
        // An action that moved focus nowhere leaves it on the closing panel, where Enter would pick again.
        window.setTimeout(() => {
            const at = opener();
            // Kept in view by its action, focus stays on the row.
            if (work.holding()) return;
            if (focusLost(at) || activeElement(at)?.closest(".beyMenu")) focusBack(at, menuPanels(uid));
        });
    };

    // Spread on the trigger and the root menu, so a press on either, or in a submenu, counts as inside.
    const outside = useClickOutside(near, () => setOpen(false), visible);

    if (!isValidElement(children)) return children;

    // The handlers touch `press` only when events fire; the rule cannot see into cloneElement.
    // eslint-disable-next-line react-hooks/refs
    const cloned = cloneElement(children as ReactElement<Record<string, unknown>>, {
        ref: setNear,
        id: triggerId,
        "aria-haspopup": "menu",
        onPointerDownCapture: (event: PointerEvent<HTMLElement>) => {
            props.onPointerDownCapture?.(event);
            outside.onPointerDownCapture(event);
        },
        "aria-expanded": visible,
        "aria-controls": visible ? menuId : undefined,
        // Mouse and pen act on press. Touch waits for the tap, so a scroll never opens it.
        onPointerDown: (event: PointerEvent<HTMLElement>) => {
            props.onPointerDown?.(event);
            press.current = null;
            if (event.pointerType === "touch" || event.button !== 0 || event.defaultPrevented || inert(event.currentTarget)) return;
            press.current = visible ? "close" : "open";
            if (visible) return closeAll(false);
            setOpen(true, "menu");
            dragToSelect(event, menuRows(uid));
        },
        onMouseDown: (event: MouseEvent<HTMLElement>) => {
            props.onMouseDown?.(event);
            // Focus stays in the menu that just opened.
            if (press.current === "open") event.preventDefault();
        },
        onClick: (event: MouseEvent<HTMLElement>) => {
            props.onClick?.(event);
            // A keyboard click has no detail, so Enter and Space always toggle.
            if (event.defaultPrevented || (press.current && event.detail > 0)) return;
            if (visible) closeAll(false);
            else setOpen(true, "first");
        },
        onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
            props.onKeyDown?.(event);
            if (event.defaultPrevented || (event.key !== "ArrowDown" && event.key !== "ArrowUp") || inert(event.currentTarget)) return;
            event.preventDefault();
            setOpen(true, event.key === "ArrowDown" ? "first" : "last");
        },
    });

    return (
        <>
            {cloned}
            {mounted && (
                <Portal near={near}>
                    <AnimatePresence onExitComplete={() => setMounted(false)}>
                        {visible && (
                            <MenuPanel
                                key="root"
                                id={menuId}
                                uid={uid}
                                entries={items}
                                depth={0}
                                anchor={() => anchor?.current ?? trigger()}
                                side={side}
                                align={align}
                                offset={offset}
                                focus={focusAt.at}
                                focusKey={focusAt.n}
                                labelledBy={label ? undefined : triggerId}
                                label={label}
                                emptyLabel={emptyLabel}
                                work={work}
                                opener={() => (returnFocus === "never" ? null : opener())}
                                closeAll={closeAll}
                                closeSelf={() => closeAll(true)}
                                onPointerDownCapture={outside.onPointerDownCapture}
                                className={className}
                                style={maxHeight === undefined ? style : { ...style, "--bey-menu-max-height": typeof maxHeight === "number" ? `${maxHeight}px` : maxHeight } as CSSProperties}
                            />
                        )}
                    </AnimatePresence>
                </Portal>
            )}
        </>
    );
}

export type MenuPanelProps = {
    ref?: Ref<HTMLDivElement>;
    id: string;
    uid: string;
    entries: MenuEntry[];
    depth: number;
    /** An element, or anything with a rect, such as a point. */
    anchor: () => { getBoundingClientRect(): Box } | null;
    side: PlaceSide;
    align: Align;
    offset: number;
    /** Too tall for either side, it slides over its anchor and scrolls only when the window is lower than the menu. */
    slides?: boolean;
    focus: Focus;
    focusKey: number;
    labelledBy?: string;
    label?: string;
    emptyLabel: string;
    /** What the rows' actions are doing, from useMenuWork beside the trigger. */
    work: MenuWork;
    /** Comes before the ids of the rows in `work`, so equal ids in two menus stay apart. */
    path?: string;
    /** What takes focus once the menu is gone, for a dialog that a row opened late. */
    opener: () => HTMLElement | null;
    /** selected: closed by picking a row, not by Escape or Tab. */
    closeAll: (refocus: boolean, selected?: boolean) => void;
    closeSelf: () => void;
    className?: string;
    style?: CSSProperties;
    onPointerEnter?: () => void;
    onPointerLeave?: () => void;
    /** From useClickOutside on the root panel: submenus sit in its React tree, so a press in any of them counts as inside. */
    onPointerDownCapture?: (event: PointerEvent) => void;
    /** Appear at rest, for a menu that replaces another one. */
    instant?: boolean;
};

// The exit reads AnimatePresence's `custom`: true when another menu takes this one's place, so it goes at once.
const PANEL_MOTION = {
    out: { opacity: 0, scale: POPOVER_SCALE },
    in: { opacity: 1, scale: 1 },
    // A closing menu takes no clicks while it fades.
    exit: (replaced?: boolean) =>
        replaced ? { opacity: 0, pointerEvents: "none" as const, transition: { duration: 0 } } : { opacity: 0, scale: POPOVER_SCALE, pointerEvents: "none" as const },
};

/** The menu itself, shared with ContextMenu and Menubar. */
export function MenuPanel({
    ref: outerRef,
    id,
    uid,
    entries,
    depth,
    anchor,
    side,
    align,
    offset,
    slides = false,
    focus,
    focusKey,
    labelledBy,
    label,
    emptyLabel,
    work,
    path = "",
    opener,
    closeAll,
    closeSelf,
    className,
    style,
    onPointerEnter,
    onPointerLeave,
    onPointerDownCapture,
    instant = false,
}: MenuPanelProps) {
    const springs = useSprings();
    const ref = useRef<HTMLDivElement>(null);
    const setRef = useMemo(() => mergeRef(ref, outerRef), [outerRef]);
    // Keyed by item id, so a row added in front (a Menubar fold) leaves it on its own row.
    const [sub, setSub] = useState<{ id: string; focus: Focus; n: number } | null>(null);
    const opens = useRef(0);
    const timer = useRef<number | undefined>(undefined);
    // The pointer heading for the open submenu: the triangle it may cross, and the row it is over on the way.
    const grace = useRef<{ area: Point[]; over: number | null; off: () => void } | null>(null);
    const [typed] = useState(typeBuffer);
    const rows = entries.filter(isItem);
    // Its row gone, the submenu is shut, so it never springs open when that row comes back.
    if (sub && !rows.some((row) => row.id === sub.id && row.items !== undefined)) setSub(null);
    // One slot for every row when any has an icon or a check, so the labels line up.
    const slot = rows.some((row) => row.icon !== undefined || row.checked !== undefined);
    const statusOf = (row: MenuItem) => work.statusOf(path + row.id, row);

    const rowEls = () => Array.from(ref.current?.querySelectorAll<HTMLElement>("[data-bey-row]") ?? []);
    const focusRow = (index: number) => rowEls()[index]?.focus();

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        return followAnchor(el, anchor, (space) => {
            const scroll = el.scrollTop;
            // Measured under the app's own cap only, then held to the room as well.
            const free = () => void (el.style.maxHeight = "var(--bey-menu-max-height, none)");
            free();
            const whole = el.offsetHeight;
            const cap = (room: number) => void (el.style.maxHeight = `min(${room}px, var(--bey-menu-max-height, ${room}px))`);
            placeAt(el, space, { side, align, offset, cap });
            if (slides && el.offsetHeight < whole) {
                free();
                const { box, dir } = space;
                const at = pointRect(dir === "rtl" ? box.left + box.width : box.left, box.top + box.height);
                // The gap keeps a press that slips a little off the rows.
                placeAt(el, { ...space, box: at }, { side: "inline-end", align: "start", offset: 4, cap });
            }
            el.scrollTop = scroll;
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [side, align, offset, slides, entries.length]);

    // The row that works took itself away, and focus with it.
    useLayoutEffect(() => {
        if (work.holding() && focusLost(ref.current)) ref.current?.focus({ preventScroll: true });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rows.map((row) => row.id).join("\n")]);

    // On each open asked for: the first or last enabled row, or the panel when there is none.
    useLayoutEffect(() => {
        const el = ref.current;
        const picked = rows.findIndex((row) => row.radio && row.checked);
        const pickedEl = rowEls()[picked];
        // Every open shows the pick, as a select does: centred when out of view, scrolling the panel only.
        if (el && pickedEl && (pickedEl.offsetTop < el.scrollTop || pickedEl.offsetTop + pickedEl.offsetHeight > el.scrollTop + el.clientHeight)) {
            el.scrollTop = pickedEl.offsetTop - (el.clientHeight - pickedEl.offsetHeight) / 2;
        }
        if (!focus) return;
        if (focus === "menu") {
            if (el) el.dataset.beyPointer = "";
            el?.focus({ preventScroll: true });
            return;
        }
        // Opened by a key over a still pointer, the row under it waits for the pointer to move.
        if (el) el.dataset.beyKeys = "";
        // A pick-one set opens on its pick.
        const index = focus === "first" && picked >= 0 && !rows[picked].disabled ? picked : nextRow(rows, -1, focus === "first" ? "Home" : "End");
        if (index >= 0) focusRow(index);
        else ref.current?.focus();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [focusKey]);

    useEffect(() => () => {
        window.clearTimeout(timer.current);
        grace.current?.off();
    }, []);

    const stopGrace = () => {
        const g = grace.current;
        if (!g) return null;
        grace.current = null;
        g.off();
        if (ref.current) delete ref.current.dataset.beyGrace;
        return g.over;
    };

    const openSub = (index: number, subFocus: Focus) => {
        stopGrace();
        window.clearTimeout(timer.current);
        // Already open from a hover: step in rather than reopen.
        const open = sub?.id === rows[index].id ? byId(`${id}-${index}-menu`, ref.current) : null;
        if (open) {
            if (subFocus) open.querySelector<HTMLElement>('[data-bey-row]:not([aria-disabled="true"])')?.focus();
            return;
        }
        setSub({ id: rows[index].id, focus: subFocus, n: ++opens.current });
    };

    // Closing with focus inside the submenu hands it back to the row that opened it.
    const closeSub = () => {
        stopGrace();
        window.clearTimeout(timer.current);
        const row = ref.current?.querySelector<HTMLElement>('[data-bey-row][aria-expanded="true"]');
        const inside = activeElement(ref.current)?.closest<HTMLElement>(`[data-bey-menu="${uid}"]`);
        setSub(null);
        if (row && inside && Number(inside.dataset.depth) > depth) row.focus();
    };

    const scheduleClose = () => {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(closeSub, CLOSE_DELAY);
    };

    // The pointer and the keyboard share one highlight: hovering focuses the row.
    const hover = (index: number) => {
        const item = rows[index];
        if (!item) return;
        // A disabled row takes no highlight, but moving onto it still leaves the open submenu.
        if (item.disabled) return void (sub && closeSub());
        rowEls()[index]?.focus({ preventScroll: true });
        if (item.items) openSub(index, null);
        else if (sub) closeSub();
    };

    // Gave up on the submenu: the row the pointer is over takes the highlight.
    const giveUp = () => {
        const over = stopGrace();
        if (over === null) return scheduleClose();
        window.clearTimeout(timer.current);
        hover(over);
    };

    const armGrace = () => {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => live.current.giveUp(), CLOSE_DELAY);
    };
    // The document listeners and the timer outlive this render, so they call through here for the current rows.
    const inView = work.inView;
    const live = useRef({ giveUp, armGrace, closeAll, opener });
    useLayoutEffect(() => {
        live.current = { giveUp, armGrace, closeAll, opener };
    });
    useEffect(() => {
        if (ref.current) openedBy(ref.current, () => live.current.opener(), inView);
    }, [inView]);

    // Another window took focus (an app switch, a click into a frame): close, as native menus do.
    useEffect(() => {
        if (depth) return;
        const el = ref.current, view = ownerWindow(el);
        const blur = () => live.current.closeAll(!!activeElement(el)?.closest(`[data-bey-menu="${uid}"]`));
        view.addEventListener("blur", blur);
        return () => view.removeEventListener("blur", blur);
    }, [depth, uid]);

    // Leaving a row toward its submenu: rows inside the triangle to it neither highlight nor open their own.
    const startGrace = (event: PointerEvent<HTMLElement>, rowId: string) => {
        stopGrace();
        const subEl = byId(`${rowId}-menu`, ref.current);
        if (!subEl) return scheduleClose();
        const area = safeTriangle({ x: event.clientX, y: event.clientY }, subEl.getBoundingClientRect());
        const move = (e: globalThis.PointerEvent) => {
            if (e.pointerType !== "mouse") return;
            if (inTriangle({ x: e.clientX, y: e.clientY }, area)) live.current.armGrace();
            else live.current.giveUp();
        };
        const doc = ownerDocument(subEl);
        grace.current = { area, over: null, off: () => doc.removeEventListener("pointermove", move) };
        doc.addEventListener("pointermove", move);
        if (ref.current) ref.current.dataset.beyGrace = "";
        armGrace();
    };

    const activate = (index: number, keyboard: boolean) => {
        const item = rows[index];
        if (!item || item.disabled || statusOf(item) === "loading") return;
        if (item.items) return openSub(index, keyboard ? "first" : null);
        work.run(path + item.id, item, rowEls()[index]);
    };

    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        // A submenu's keys reach here through its portal; it has handled them.
        if (!event.currentTarget.contains(event.target as Node)) return;
        const key = event.key;
        ownerRoot(event.currentTarget).querySelectorAll<HTMLElement>(menuPanels(uid)).forEach((menu) => delete menu.dataset.beyPointer);
        const at = rowEls().indexOf(activeElement(event.currentTarget) as HTMLElement);
        // A submenu opens on the inline end, so RTL swaps the arrows.
        const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
        const [into, out] = rtl ? ["ArrowLeft", "ArrowRight"] : ["ArrowRight", "ArrowLeft"];
        // Focus goes back to the trigger, and the Tab carries on from there.
        if (key === "Tab") return closeAll(true);
        // The keys move the highlight: a row the list scrolls under a still pointer waits for the pointer to move.
        const moveTo = (index: number) => {
            event.currentTarget.dataset.beyKeys = "";
            // Off the row whose submenu the pointer opened, that submenu closes.
            if (sub && rows[index]?.id !== sub.id) closeSub();
            focusRow(index);
        };
        if (key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End") moveTo(nextRow(rows, at, key));
        else if (key === "Escape" || (key === out && depth > 0)) closeSelf();
        else if (key === into && rows[at]?.items && !rows[at].disabled) openSub(at, "first");
        // A space mid-word is part of the search, not a pick.
        else if (key === "Enter" || (key === " " && !typed.active)) activate(at, true);
        else if (key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
            const found = typeahead(rows, typed.add(key), at);
            if (found >= 0) moveTo(found);
        } else return;
        event.preventDefault();
        event.stopPropagation();
    };

    const unpress = (event: PointerEvent<HTMLElement>) => {
        delete event.currentTarget.dataset.pressed;
    };

    const enterRow = (event: PointerEvent<HTMLElement>, index: number, expanded: boolean) => {
        if (event.pointerType !== "mouse" || ref.current?.dataset.beyKeys !== undefined) return;
        const g = grace.current;
        if (g && !expanded && inTriangle({ x: event.clientX, y: event.clientY }, g.area)) {
            // A disabled row never takes the highlight, so giving up over it closes the submenu.
            g.over = rows[index]?.disabled ? null : index;
            return;
        }
        stopGrace();
        hover(index);
    };

    const leaveRow = (event: PointerEvent<HTMLElement>, index: number, expanded: boolean, rowId: string) => {
        unpress(event);
        if (event.pointerType !== "mouse") return;
        if (grace.current?.over === index) grace.current.over = null;
        if (expanded) startGrace(event, rowId);
    };

    let rowIndex = 0;
    const renderRow = (item: MenuItem) => {
        const index = rowIndex++;
        const rowId = `${id}-${index}`;
        const hasSub = item.items !== undefined;
        const expanded = hasSub && sub?.id === item.id;
        const status = statusOf(item);
        const mark = status === "idle" ? null : status === "loading" ? <span className="beySpinner" /> : status === "success" ? <CheckGlyph /> : <AlertGlyph />;
        return (
            <Fragment key={item.id}>
                <div
                    id={rowId}
                    data-bey-row=""
                    role={item.checked === undefined ? "menuitem" : item.radio ? "menuitemradio" : "menuitemcheckbox"}
                    aria-checked={item.checked}
                    aria-disabled={item.disabled || undefined}
                    aria-busy={status === "loading" || undefined}
                    aria-description={status === "error" ? item.errorLabel ?? work.errorLabel : undefined}
                    data-bey-status={status === "idle" ? undefined : status}
                    aria-haspopup={hasSub ? "menu" : undefined}
                    aria-expanded={hasSub ? expanded : undefined}
                    aria-controls={expanded ? `${rowId}-menu` : undefined}
                    tabIndex={-1}
                    className={cx(
                        "beyMenu__item",
                        item.tone === "danger" && "beyMenu__item--danger",
                        item.disabled && "deactive",
                        !slot && !hasSub && item.trailing === undefined && (item.shortcut === undefined ? "beyMenu__item--room" : "beyMenu__item--touchRoom"),
                        !slot && mark && "beyMenu__item--marked",
                    )}
                    onClick={() => activate(index, false)}
                    // Drawn on press, for touch, which has no hover.
                    onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
                        if (!item.disabled) event.currentTarget.dataset.pressed = "";
                    }}
                    onPointerUp={unpress}
                    onPointerCancel={unpress}
                    onPointerEnter={(event: PointerEvent<HTMLDivElement>) => enterRow(event, index, expanded)}
                    // The pointer moved after the keys did: the row under it takes the highlight again.
                    onPointerMove={(event: PointerEvent<HTMLDivElement>) => {
                        if (event.pointerType !== "mouse" || ref.current?.dataset.beyKeys === undefined) return;
                        delete ref.current.dataset.beyKeys;
                        enterRow(event, index, expanded);
                    }}
                    onPointerLeave={(event: PointerEvent<HTMLDivElement>) => leaveRow(event, index, expanded, rowId)}
                >
                    {slot && (
                        <span className={cx("beyMenu__icon", mark && "beyMenu__mark")}>
                            {mark ?? (item.icon !== undefined ? renderIcon(item.icon) : item.checked ? <CheckGlyph /> : null)}
                        </span>
                    )}
                    <span className="beyMenu__label">{item.content ?? item.label}</span>
                    {item.trailing !== undefined && <span className="beyMenu__trailing">{item.trailing}</span>}
                    {item.shortcut !== undefined && <kbd className="beyMenu__kbd" aria-hidden="true">{item.shortcut}</kbd>}
                    {/* A row with its own icon keeps it and shows the check at the end, its slot held while unchecked. */}
                    {item.icon !== undefined && item.checked !== undefined && <span className="beyMenu__check">{item.checked && <CheckGlyph />}</span>}
                    {hasSub && <span className="beyMenu__chevron"><MenuChevron /></span>}
                    {!slot && mark && <span className="beyMenu__icon beyMenu__mark beyMenu__mark--end">{mark}</span>}
                </div>
                {hasSub && (
                    <Portal near={ref}>
                        <AnimatePresence>
                            {expanded && (
                                <MenuPanel
                                    key="sub"
                                    id={`${rowId}-menu`}
                                    uid={uid}
                                    entries={item.items!}
                                    depth={depth + 1}
                                    anchor={() => byId(rowId, ref.current)}
                                    side="inline-end"
                                    align="start"
                                    offset={0}
                                    focus={sub?.focus ?? null}
                                    focusKey={sub?.n ?? 0}
                                    labelledBy={rowId}
                                    emptyLabel={emptyLabel}
                                    work={work}
                                    path={`${path}${item.id}/`}
                                    opener={opener}
                                    closeAll={closeAll}
                                    closeSelf={closeSub}
                                    onPointerEnter={() => {
                                        stopGrace();
                                        window.clearTimeout(timer.current);
                                    }}
                                    onPointerLeave={scheduleClose}
                                />
                            )}
                        </AnimatePresence>
                    </Portal>
                )}
            </Fragment>
        );
    };

    // Labels open a group that runs to the next label or divider.
    const blocks: ReactNode[] = [];
    let group: { label: MenuLabel; rows: ReactNode[] } | null = null;
    const flush = () => {
        if (!group) return;
        const headingId = `${id}-${group.label.id}`;
        blocks.push(
            <div key={group.label.id} role="group" aria-labelledby={headingId}>
                <div id={headingId} className="beyMenu__heading">{group.label.label}</div>
                {group.rows}
            </div>,
        );
        group = null;
    };
    for (const entry of entries) {
        if (entry.type === "label") {
            flush();
            group = { label: entry, rows: [] };
        } else if (entry.type === "divider") {
            flush();
            blocks.push(<div key={entry.id} role="separator" className="beyMenu__divider" />);
        } else {
            const node = renderRow(entry);
            if (group) group.rows.push(node);
            else blocks.push(node);
        }
    }
    flush();

    return (
        <motion.div
            ref={setRef}
            id={id}
            role="menu"
            tabIndex={-1}
            aria-labelledby={labelledBy}
            aria-label={labelledBy ? undefined : label}
            data-bey-menu={uid}
            data-depth={depth}
            className={cx("beyMenu", "ui-text", className)}
            style={{ ...style, zIndex: depth ? `calc(var(--z-overlay) + ${depth})` : undefined }}
            onKeyDown={onKeyDown}
            onPointerDownCapture={(event) => {
                event.currentTarget.dataset.beyPointer = "";
                onPointerDownCapture?.(event);
            }}
            onPointerEnter={(event) => { if (event.pointerType === "mouse") onPointerEnter?.(); }}
            onPointerMove={(event) => {
                if (event.pointerType !== "mouse") return;
                delete event.currentTarget.dataset.beyKeys;
                // Not for a menu that opened under a resting pointer, where the keys still need their ring.
                if (event.movementX || event.movementY) event.currentTarget.dataset.beyPointer = "";
            }}
            onPointerLeave={(event) => { if (event.pointerType === "mouse") onPointerLeave?.(); }}
            variants={PANEL_MOTION}
            initial={instant ? false : "out"}
            animate="in"
            exit="exit"
            transition={springs.popover}
        >
            {rows.length === 0 && (
                <div role="menuitem" aria-disabled="true" tabIndex={-1} className="beyMenu__item beyMenu__item--empty">
                    {emptyLabel}
                </div>
            )}
            {blocks}
        </motion.div>
    );
}
