"use client";

import {
    Children,
    Fragment,
    createContext,
    isValidElement,
    useContext,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type ComponentProps,
    type MouseEvent,
    type ReactNode,
    type Ref,
} from "react";

import { LayoutGroup, MotionConfig, motion } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { usePointsFrom } from "../../animate/usePointsFrom";
import { useSwing } from "../../animate/useSwing";
import { ownerWindow, scaleOf } from "../../dom";
import { ChevronGlyph, MenuGlyph, SidebarGlyph } from "../../icon/statusGlyphs";
import { ariaKeys, isCommandPlatform, useShortcut } from "../../keys/shortcuts";
import { EarlyMedia } from "../../media/EarlyMedia";
import { BREAKPOINTS, useMedia } from "../../media/useBreakpoint";
import { useControllableState } from "../../state/useControllableState";
import { usePersistentState } from "../../state/usePersistentState";
import Badge from "../badge/Badge";
import Button, { type ButtonProps } from "../button/Button";
import Kbd from "../kbd/Kbd";
import ResizeHandle from "../resizeHandle/ResizeHandle";
import Sheet from "../sheet/Sheet";
import Tooltip from "../tooltip/Tooltip";
import { cx, mergeRef, isDev } from "../../utils";
import { useCollapse } from "../../animate/useCollapse";
import { SIDEBAR_LABELS, type SidebarLabels } from "./labels";
import "./sidebar.css";

type Stored = { width: number; collapsed: boolean };

type SidebarContextValue = {
    value?: string;
    /** Collapsed to the icon rail (never in the drawer). */
    rail: boolean;
    select: (value: string) => void;
    expand: () => void;
    indicatorId: string;
    fromSidebar: (point: { x: number; y: number }) => { x: number; y: number };
};

const SidebarContext = createContext<SidebarContextValue | null>(null);
// True inside an item's sub list.
const NestedContext = createContext(false);
// True under a shut parent that already carries the current page's indicator, so the page itself draws none.
const CoveredContext = createContext(false);

const noSubscribe = () => () => {};
// The rail width before it is measured (the server, jsdom).
const RAIL_FALLBACK = 56;

const validStored = (v: unknown) =>
    v === null || (typeof v === "object" && Number.isFinite((v as Stored).width) && typeof (v as Stored).collapsed === "boolean");

/** Whether an item somewhere under `node` has this value. */
function holds(node: ReactNode, value: string): boolean {
    return Children.toArray(node).some((child) => {
        if (!isValidElement(child)) return false;
        const props = child.props as { value?: string; items?: ReactNode; children?: ReactNode };
        if (child.type === Fragment) return holds(props.children, value);
        return props.value === value || (props.items !== undefined && holds(props.items, value));
    });
}

export type SidebarProps = {
    /** The current page's item value. That item gets aria-current="page" and the indicator. */
    value?: string;
    /** Called with an item's value when it is pressed. */
    onValueChange?: (value: string) => void;
    /** Names the navigation landmark. */
    label?: string;
    /** The top row beside the fold button, such as a logo and name. Faded and out of the tab order in the rail. */
    header?: ReactNode;
    /** Pinned under the scrolling list, such as a Sidebar.Group of settings and account. */
    footer?: ReactNode;
    /** Folded to the icon rail. */
    collapsed?: boolean;
    /** Uncontrolled starting fold. */
    defaultCollapsed?: boolean;
    /** Called when the toggle, the shortcut, a drag or a key folds or opens it. */
    onCollapsedChange?: (collapsed: boolean) => void;
    /** Adds a handle on the edge: drag, arrow keys, Home to fold, Enter or a double click to reset. A drag or flick past half way
     *  to the rail folds it. */
    resizable?: boolean;
    /** Controlled open width in px. */
    width?: number;
    /** Uncontrolled starting width, and where a reset goes. */
    defaultWidth?: number;
    /** Called once per resize: on release, on a key, on a reset. */
    onWidthChange?: (width: number) => void;
    /** The narrowest open width. A drag past it gives a little, then settles back. */
    minWidth?: number;
    /** The widest open width. A drag past it gives a little, then settles back. */
    maxWidth?: number;
    /** Remembers the width and the fold in localStorage under this key. A bad stored value is ignored. */
    storageKey?: string;
    /** Toggles the rail (the drawer when narrow) from anywhere on the page. false for none. */
    shortcut?: string | false;
    /** Below this viewport width in px it becomes a drawer, opened from a menu button. false keeps it a column. */
    drawerBelow?: number | false;
    /** Whether the drawer is open, controlled. */
    open?: boolean;
    /** Whether the drawer starts open, uncontrolled. */
    defaultOpen?: boolean;
    /** Called when the drawer opens or closes. */
    onOpenChange?: (open: boolean) => void;
    /** false hides the menu button the drawer opens from, for an app that opens it with its own through `open`. */
    trigger?: boolean;
    /** Every visible and announced string. */
    labels?: Partial<SidebarLabels>;
    ref?: Ref<HTMLElement>;
} & Omit<ComponentProps<"nav">, "ref">;

/** Side navigation: groups of items that fold to an icon rail, an optional resize edge, and a drawer on a narrow screen. */
function Sidebar({
    value,
    onValueChange,
    label = "Main",
    header,
    footer,
    collapsed: collapsedProp,
    defaultCollapsed = false,
    onCollapsedChange,
    resizable = false,
    width: widthProp,
    defaultWidth = 256,
    onWidthChange,
    minWidth = 200,
    maxWidth = 400,
    storageKey,
    shortcut = "mod+b",
    drawerBelow = BREAKPOINTS.tablet,
    open: openProp,
    defaultOpen = false,
    onOpenChange,
    trigger = true,
    labels: labelsProp,
    className,
    children,
    ref,
    ...rest
}: SidebarProps) {
    const labels = { ...SIDEBAR_LABELS, ...labelsProp };
    const uid = useId();
    const navId = rest.id ?? `${uid}nav`;
    const indicatorId = `${uid}ind`;
    const navRef = useRef<HTMLElement>(null);
    const setNav = useMemo(() => mergeRef(navRef, ref), [ref]);
    const probe = useRef<HTMLSpanElement>(null);
    const client = useSyncExternalStore(noSubscribe, () => true, () => false);
    const command = useSyncExternalStore(noSubscribe, isCommandPlatform, () => false);

    const [stored, setStored] = usePersistentState<Stored | null>(storageKey ?? "", null, { validate: validStored });
    const [own, setOwn] = useState<Stored>({ width: defaultWidth, collapsed: defaultCollapsed });
    const base = (storageKey && stored) || own;
    const collapsed = collapsedProp ?? base.collapsed;
    const clampWidth = (n: number) => Math.min(maxWidth, Math.max(minWidth, n));
    const width = clampWidth(widthProp ?? base.width);

    const query = `(max-width: ${(drawerBelow || 0) - 0.02}px)`;
    const narrow = useMedia(query);
    const drawer = drawerBelow !== false && narrow;
    // A server render holds both layouts, and the screen picks one before script runs.
    const early = !client && drawerBelow !== false;
    const [ownOpen, setOwnOpen] = useState(defaultOpen);
    const wanted = openProp ?? ownOpen;
    const open = drawer && wanted;
    const wasDrawer = useRef(drawer);

    const [rail, setRail] = useState(RAIL_FALLBACK);
    const [measured, setMeasured] = useState(false);

    const update = (next: Partial<Stored>) => {
        const merged = { width, collapsed, ...next };
        setOwn(merged);
        if (storageKey) setStored(merged);
        if (merged.collapsed !== collapsed) onCollapsedChange?.(merged.collapsed);
        if (merged.width !== width) onWidthChange?.(merged.width);
    };
    const setOpen = (next: boolean) => {
        setOwnOpen(next);
        onOpenChange?.(next);
    };
    const toggle = () => (drawer ? setOpen(!open) : update({ collapsed: !collapsed }));

    // As a column the drawer is shut, so it does not spring open on the next narrow screen. Leaving the drawer says so.
    useEffect(() => {
        if (!drawer && wanted) {
            if (wasDrawer.current) setOpen(false);
            else setOwnOpen(false);
        }
        wasDrawer.current = drawer;
        // Only a change of layout shuts it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [drawer]);

    useShortcut(shortcut || "", toggle, { enabled: Boolean(shortcut), label: labels.shortcut });

    // The rail is the item and padding tokens added up in CSS, so it follows density and text size.
    useLayoutEffect(() => {
        const el = probe.current;
        if (!el) return;
        const read = () => {
            setRail(Math.round(el.getBoundingClientRect().width / scaleOf(el)) || RAIL_FALLBACK);
            setMeasured(true);
        };
        read();
        const view = ownerWindow(el);
        if (!view.ResizeObserver) return;
        const observer = new view.ResizeObserver(read);
        observer.observe(el);
        return () => observer.disconnect();
    }, [drawer]);


    const fromSidebar = usePointsFrom(navRef);

    const context: SidebarContextValue = {
        value,
        fromSidebar,
        rail: collapsed && !drawer,
        indicatorId,
        select: (next) => {
            onValueChange?.(next);
            if (drawer) setOpen(false);
        },
        expand: () => update({ collapsed: false }),
    };

    const toggleName = collapsed ? labels.expand : labels.collapse;

    const nav = (
        <nav
            aria-label={label}
            {...rest}
            ref={setNav}
            id={navId}
            data-collapsed={(collapsed && !drawer) || undefined}
            data-drawer={drawer || undefined}
            data-early={early ? uid : undefined}
            className={cx("beySidebar", "ui-text", !drawer && "ui-content-container", resizable && !drawer && "beySidebar--resizable", className)}
        >
            {!drawer && <span ref={probe} className="beySidebar__probe" aria-hidden="true" />}
            {(header !== undefined || !drawer) && (
                <div className="beySidebar__top">
                    {header !== undefined && <div className="beySidebar__header">{header}</div>}
                    {!drawer && (
                        <Tooltip content={shortcut ? <>{toggleName} <Kbd keys={shortcut} /></> : toggleName} kind="label" side={collapsed ? "right" : "bottom"}>
                            <Button
                                tone="nav"
                                icon={<SidebarGlyph />}
                                label={toggleName}
                                tooltip={false}
                                aria-expanded={!collapsed}
                                aria-controls={navId}
                                aria-keyshortcuts={shortcut ? ariaKeys(shortcut, command) : undefined}
                                onClick={toggle}
                                className="beySidebar__toggle"
                            />
                        </Tooltip>
                    )}
                </div>
            )}
            {/* layoutScroll: the indicator's layout animation measures through this scroller's offset. */}
            <motion.div layoutScroll className="beySidebar__body scroll-contain">{children}</motion.div>
            {footer !== undefined && <div className="beySidebar__footer">{footer}</div>}
            {!drawer && (
                <ResizeHandle
                    // Remounts once a stored size or the measured rail is known, so neither glides in on load.
                    key={`${client}-${measured}`}
                    hidden={!resizable}
                    value={collapsed ? rail : width}
                    onChange={(next) => update(next === rail ? { collapsed: true } : { collapsed: false, width: next })}
                    min={minWidth}
                    max={maxWidth}
                    collapsedValue={rail}
                    resetValue={clampWidth(defaultWidth)}
                    unit="px"
                    cssVar="--bey-sidebar-size"
                    target={navRef}
                    controls={navId}
                    label={labels.resize}
                    className="beySidebar__resize"
                />
            )}
        </nav>
    );

    const opener = trigger && (
        <Button
            // The same button before and after hydration, so it keeps focus.
            key="trigger"
            tone="ghost"
            shape="square"
            icon={<MenuGlyph />}
            label={labels.open}
            aria-haspopup="dialog"
            aria-expanded={open}
            data-early={early ? uid : undefined}
            onClick={() => setOpen(true)}
            className="beySidebar__trigger"
        />
    );

    return (
        <SidebarContext.Provider value={context}>
            <LayoutGroup id={indicatorId}>
                {drawer ? (
                    <>
                        {opener}
                        <Sheet open={open} onClose={() => setOpen(false)} side="left" title={labels.drawer} className="beySidebar__sheet">
                            {nav}
                        </Sheet>
                    </>
                ) : (
                    <>
                        {early && (
                            <EarlyMedia
                                query={query}
                                match={`.beySidebar[data-early="${uid}"]{display:none!important}`}
                                other={`.beySidebar__trigger[data-early="${uid}"]{display:none!important}`}
                            />
                        )}
                        {early && opener}
                        {nav}
                    </>
                )}
            </LayoutGroup>
        </SidebarContext.Provider>
    );
}

export type SidebarGroupProps = {
    /** The group's name. A thin rule stands in for it in the rail. */
    label?: string;
    /** The label folds the group away. */
    collapsible?: boolean;
    /** Starts open when it holds the current page and opens when the current page moves into it. The rail always shows the items. */
    open?: boolean;
    /** Whether a collapsible group starts open. One that holds the current page starts open either way. */
    defaultOpen?: boolean;
    /** Called when the group opens or closes. */
    onOpenChange?: (open: boolean) => void;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref">;

/** A list of items under an optional label. Items always sit in a group, which draws the list. */
function SidebarGroup({ label, collapsible = false, open, defaultOpen = true, onOpenChange, className, children, ref, ...rest }: SidebarGroupProps) {
    const bar = useContext(SidebarContext);
    const uid = useId();
    const holdsCurrent = collapsible && bar?.value !== undefined && holds(children, bar.value);
    const [own, setOwn] = useState(defaultOpen || holdsCurrent);
    const opened = !collapsible || (open ?? own);
    // The rail is for reaching every item, so a folded group shows there and folds again when it widens.
    const shown = opened || Boolean(bar?.rail);
    const panel = useRef<HTMLDivElement>(null);
    const startHidden = useCollapse(panel, shown);
    const labelId = `${uid}label`;
    const panelId = `${uid}panel`;
    const labelled = label !== undefined;

    const setOpened = (next: boolean) => {
        setOwn(next);
        onOpenChange?.(next);
    };

    // A current page that moves into a folded group opens it. Only a new page does: a group the user folds over it stays folded.
    const [seen, setSeen] = useState(bar?.value);
    const [autoOpens, setAutoOpens] = useState(0);
    if (seen !== bar?.value) {
        setSeen(bar?.value);
        if (holdsCurrent && !opened) {
            setOwn(true);
            setAutoOpens((n) => n + 1);
        }
    }
    // Told before paint, so a controlled group's parent follows without a folded frame.
    useLayoutEffect(() => {
        if (autoOpens) onOpenChange?.(true);
        // Only a new auto open is news.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoOpens]);

    return (
        <div {...rest} ref={ref} data-state={shown ? "open" : "closed"} className={cx("beySidebar__group", labelled && "beySidebar__group--labelled", className)}>
            {labelled && (
                <div className="beySidebar__groupHead">
                    {collapsible ? (
                        <Button
                            id={labelId}
                            tone="nav"
                            shape="bar"
                            size="sm"
                            iconEnd={<span className="beySidebar__chevron"><ChevronGlyph /></span>}
                            aria-expanded={shown}
                            aria-controls={panelId}
                            tooltip={false}
                            data-marked={(holdsCurrent && !shown) || undefined}
                            onClick={() => setOpened(!opened)}
                            className="beySidebar__groupLabel"
                        >
                            {label}
                        </Button>
                    ) : (
                        <span id={labelId} className="beySidebar__groupLabel">{label}</span>
                    )}
                    <span className="beySidebar__rule" aria-hidden="true" />
                </div>
            )}
            <div ref={panel} id={panelId} hidden={startHidden} className="beySidebar__panel">
                <ul aria-labelledby={labelled ? labelId : undefined} className="beySidebar__list">{children}</ul>
            </div>
        </div>
    );
}

export type SidebarItemProps = {
    /** Matched against the sidebar's value. Leave out on an item that only opens its sub list. */
    value?: string;
    /** An `iconify:` name or any node. Top level items need one, the rail shows nothing else. */
    icon?: ReactNode;
    /** The label. With asChild, the child's own text is. */
    children: ReactNode;
    /** A count after the label, on the icon's corner in the rail. 0 hides it. */
    badge?: number;
    /** Larger counts show as "99+". */
    badgeMax?: number;
    /** What a screen reader hears after the label for the count. */
    badgeLabel?: (count: number) => string;
    /** Nested Sidebar.Items. The item then opens and shuts them instead of navigating. */
    items?: ReactNode;
    /** The sub list. Starts open when it holds the current page. */
    open?: boolean;
    /** Whether the sub list starts open. Left out, it does when it holds the current page. */
    defaultOpen?: boolean;
    /** Called when the sub list opens or closes. */
    onOpenChange?: (open: boolean) => void;
    /** Runs on press, before the sidebar's onValueChange. preventDefault() stops that. */
    onSelect?: (event: MouseEvent<HTMLElement>) => void;
} & Omit<ButtonProps, "value" | "icon" | "badge" | "children" | "onClick" | "tone" | "shape" | "size" | "fullWidth" | "collapsed" | "pressed" | "onPressedChange" | "tooltip">;

function SidebarItem({
    value,
    icon,
    children,
    badge,
    badgeMax = 99,
    badgeLabel = (count) => `${count} new`,
    items,
    open,
    defaultOpen,
    onOpenChange,
    onSelect,
    ref,
    ...rest
}: SidebarItemProps) {
    const bar = useContext(SidebarContext);
    if (!bar) throw new Error("[Sidebar] Sidebar.Item must sit inside <Sidebar>.");
    const nested = useContext(NestedContext);
    const covered = useContext(CoveredContext);
    const pill = useRef<HTMLSpanElement>(null);
    const swing = useSwing(useSprings().slide, pill, ".beySidebar__body");
    const uid = useId();
    const parent = items !== undefined;
    const holdsCurrent = parent && bar.value !== undefined && holds(items, bar.value);
    const [wanted, setShown] = useControllableState({ value: open, defaultValue: defaultOpen ?? holdsCurrent, onChange: onOpenChange });
    const shown = parent && wanted;
    const panel = useRef<HTMLDivElement>(null);
    const startHidden = useCollapse(panel, shown);
    const current = value !== undefined && bar.value === value;
    // A shut parent stands in for the current page it holds, and is then the only one marked.
    const marked = !covered && (current || (holdsCurrent && (bar.rail || !shown)));
    // The text Button names itself with: with asChild, the child's own.
    const text = rest.asChild && isValidElement(children) ? (children.props as { children?: ReactNode }).children : children;
    const name = typeof text === "string" ? text : rest.label;
    const panelId = `${uid}sub`;

    useEffect(() => {
        if (isDev && !nested && icon === undefined) {
            console.warn("[Sidebar] A top level Sidebar.Item has no icon, so it shows as an empty button in the rail.");
        }
    }, [nested, icon]);

    return (
        <li className="beySidebar__cell">
            <div className="beySidebar__row" data-badge={badge ? "" : undefined}>
                {marked && (
                    <MotionConfig transformPagePoint={bar.fromSidebar}>
                        <motion.span
                            ref={pill}
                            layoutId={`${bar.indicatorId}-indicator`}
                            className="beySidebar__indicator"
                            {...swing}
                            aria-hidden="true"
                        />
                    </MotionConfig>
                )}
                <Button
                    {...rest}
                    ref={ref}
                    tone="nav"
                    shape="bar"
                    icon={icon}
                    iconEnd={parent ? <span className="beySidebar__chevron"><ChevronGlyph /></span> : rest.iconEnd}
                    tooltip={bar.rail && name ? name : false}
                    tooltipSide="right"
                    aria-current={current ? "page" : undefined}
                    aria-expanded={parent ? shown : undefined}
                    aria-controls={parent ? panelId : undefined}
                    data-marked={marked || undefined}
                    badge={badge ? (
                        <>
                            <Badge tone="accent" size="sm" aria-hidden="true">{badge > badgeMax ? `${badgeMax}+` : badge}</Badge>
                            <span className="sr-only">{`, ${badgeLabel(badge)}`}</span>
                        </>
                    ) : undefined}
                    onClick={(event) => {
                        onSelect?.(event);
                        if (event.defaultPrevented) return;
                        // A modified click on a link opens a new tab or window: this page stays, so does the drawer.
                        if (event.currentTarget.tagName === "A" && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
                        if (parent) {
                            // The rail has no room for the sub list, so it opens the sidebar too.
                            if (bar.rail) {
                                bar.expand();
                                setShown(true);
                            } else setShown(!shown);
                        } else if (value !== undefined) bar.select(value);
                    }}
                    className={cx("beySidebar__item", rest.className)}
                >
                    {children}
                </Button>
            </div>
            {parent && (
                <div ref={panel} id={panelId} hidden={startHidden} className="beySidebar__sub">
                    <NestedContext.Provider value={true}>
                        <CoveredContext.Provider value={covered || marked}>
                            <ul className="beySidebar__list">{items}</ul>
                        </CoveredContext.Provider>
                    </NestedContext.Provider>
                </div>
            )}
        </li>
    );
}

Sidebar.Group = SidebarGroup;
Sidebar.Item = SidebarItem;

export default Sidebar;
export { SidebarGroup, SidebarItem };
