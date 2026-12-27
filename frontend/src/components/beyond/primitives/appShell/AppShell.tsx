"use client";

import {
    cloneElement,
    isValidElement,
    useEffect,
    useId,
    useRef,
    useState,
    type ComponentProps,
    type CSSProperties,
    type ReactElement,
    type ReactNode,
    type Ref,
} from "react";

import { MenuGlyph, SidebarGlyph } from "../../icon/statusGlyphs";
import { EarlyMedia } from "../../media/EarlyMedia";
import { BREAKPOINTS, useMedia } from "../../media/useBreakpoint";
import { useControllableState } from "../../state/useControllableState";
import { useHydrated } from "../../state/useHydrated";
import Button from "../button/Button";
import Sheet from "../sheet/Sheet";
import Sidebar, { type SidebarProps } from "../sidebar/Sidebar";
import { useCollapse } from "../../animate/useCollapse";
import StickyBar from "../stickyBar/StickyBar";
import { APP_SHELL_LABELS, type AppShellLabels } from "./labels";
import { cx } from "../../utils";
import "./appShell.css";

/** The media query a `<Sidebar drawerBelow>` uses, so the shell and the sidebar switch on the same frame. */
const below = (px: number | false) => `(max-width: ${(px || 0) - 0.02}px)`;

/** A slot counts once it holds something, so `aside={selected && <Details />}` draws no empty column. */
const given = (node: ReactNode) => node !== undefined && node !== null && node !== false;

export type AppShellProps = {
    /** A `<Sidebar>`. The shell pins it beside the page and, below `drawerBelow`, opens its drawer from the top bar. Any other node stays a column. */
    sidebar?: ReactNode;
    /** The top bar's content, such as a title, a search field and actions. It sticks over the page and gains a surface once content scrolls under it. */
    header?: ReactNode;
    /** A panel on the far side, such as details of the selected item. A button at the end of the top bar shows and hides it. */
    aside?: ReactNode;
    /** The aside column is shown. Below `asideBelow` the aside is a sheet instead, which `asideSheetOpen` drives. */
    asideOpen?: boolean;
    /** Whether the aside column shows at first. It never opens the sheet. */
    defaultAsideOpen?: boolean;
    /** Called when the aside column should show or hide. */
    onAsideOpenChange?: (open: boolean) => void;
    /** The aside sheet is open, below `asideBelow`. Leave it out and the button alone opens it. */
    asideSheetOpen?: boolean;
    /** Asked for by the button, Escape, the backdrop and a change of layout. */
    onAsideSheetOpenChange?: (open: boolean) => void;
    /** The aside column's width in px. */
    asideWidth?: number;
    /** Below this viewport width in px the sidebar is a drawer. false keeps it a column. Defaults to the Sidebar's own `drawerBelow`, else 641. */
    drawerBelow?: number | false;
    /** Below this viewport width in px the aside is a sheet. false keeps it a column. */
    asideBelow?: number | false;
    /** Fills and scrolls its own box instead of the page, for a preview or an app inside a frame. The parent needs a height; notch insets are left out. */
    contained?: boolean;
    /** The page. */
    children?: ReactNode;
    /** skip, menu, aside, showAside and hideAside: every string it shows or announces. */
    labels?: Partial<AppShellLabels>;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "children">;

/** The frame of an app: a skip link, a sidebar, a sticky top bar over the page, and an optional aside. On a narrow screen the sidebar and aside become sheets. */
export default function AppShell({
    sidebar,
    header,
    aside,
    asideOpen: asideOpenProp,
    defaultAsideOpen = true,
    onAsideOpenChange,
    asideSheetOpen,
    onAsideSheetOpenChange,
    asideWidth = 320,
    drawerBelow: drawerBelowProp,
    asideBelow = BREAKPOINTS.desktop,
    contained = false,
    children,
    labels: labelsProp,
    className,
    style,
    ref,
    ...rest
}: AppShellProps) {
    const labels = { ...APP_SHELL_LABELS, ...labelsProp };
    const uid = useId();
    const mainId = `${uid}main`;
    const asideId = `${uid}aside`;
    const main = useRef<HTMLElement>(null);

    const isSidebar = isValidElement(sidebar) && sidebar.type === Sidebar;
    // The sidebar's own open, onOpenChange and drawerBelow still work: the shell only takes over the button.
    const own = isSidebar ? (sidebar as ReactElement<SidebarProps>).props : undefined;
    const drawerBelow = drawerBelowProp ?? own?.drawerBelow ?? BREAKPOINTS.tablet;
    const drawer = useMedia(below(drawerBelow)) && drawerBelow !== false && isSidebar;
    const [menuOpen, setMenuOpen] = useState(false);

    const asideSheet = useMedia(below(asideBelow)) && asideBelow !== false;
    const [asideOpen, setAsideOpen] = useControllableState({ value: asideOpenProp, defaultValue: defaultAsideOpen, onChange: onAsideOpenChange });
    const [sheetOpen, setSheetOpen] = useControllableState({ value: asideSheetOpen, defaultValue: false, onChange: onAsideSheetOpenChange });
    // A change of layout shuts the sheet, so it does not spring open on the next narrow screen.
    // Hydration is not one: the server only guessed wide, and a sheet asked for from the start stays open.
    const hydrated = useHydrated();
    const [layout, setLayout] = useState(hydrated ? asideSheet : null);
    const [shutting, setShutting] = useState(false);
    if (hydrated && layout !== asideSheet) {
        setLayout(asideSheet);
        if (layout !== null) setShutting(sheetOpen);
    } else if (shutting && !sheetOpen) setShutting(false);
    useEffect(() => {
        if (shutting) setSheetOpen(false);
    }, [shutting, setSheetOpen]);

    const hasAside = given(aside);
    const sheetShown = sheetOpen && !shutting;
    const asideShown = asideSheet ? sheetShown : asideOpen;
    const toggleAside = () => (asideSheet ? setSheetOpen(!sheetShown) : setAsideOpen(!asideOpen));

    const menuShown = own?.open ?? menuOpen;
    const setMenu = (open: boolean) => {
        setMenuOpen(open);
        own?.onOpenChange?.(open);
    };
    const nav = isSidebar
        ? cloneElement(sidebar as ReactElement<SidebarProps>, { drawerBelow, trigger: false, open: menuShown, onOpenChange: setMenu })
        : sidebar;

    // A server render holds both layouts, and the screen picks one before script runs.
    const early = !hydrated && isSidebar && drawerBelow !== false;
    const earlyAside = !hydrated && hasAside && asideBelow !== false;
    const root = `.beyAppShell[data-early="${uid}"]`;
    const barAlways = given(header) || hasAside;
    const bar = barAlways || drawer || early;

    return (
        <div
            {...rest}
            ref={ref}
            data-drawer={drawer || undefined}
            data-early={early || earlyAside ? uid : undefined}
            className={cx("beyAppShell", "ui-text", contained && "beyAppShell--contained scroll-contain", className)}
            style={{ "--bey-app-shell-aside": `${asideWidth}px`, ...style } as CSSProperties}
        >
            {early && (
                <EarlyMedia
                    query={below(drawerBelow)}
                    match={`${root}{padding-inline:0!important}${root}>.beyAppShell__side{display:none!important}`}
                    other={`${root}>.beyAppShell__column>.beyAppShell__bar${barAlways ? ">.beyAppShell__menu" : ""}{display:none!important}`}
                />
            )}
            {earlyAside && <EarlyMedia query={below(asideBelow)} match={`${root}>.beyAppShell__aside{display:none!important}`} />}
            <Button
                asChild
                tone="primary"
                className="beyAppShell__skip"
                onClick={(event) => {
                    // Focus, not the hash: the URL stays the app's.
                    event.preventDefault();
                    main.current?.focus();
                }}
            >
                <a href={`#${mainId}`}>{labels.skip}</a>
            </Button>
            {given(sidebar) && <div className="beyAppShell__side">{nav}</div>}
            <div className="beyAppShell__column">
                {bar && (
                    <StickyBar className="beyAppShell__bar" safeArea={drawer}>
                        {(drawer || early) && (
                            <Button
                                className="beyAppShell__menu"
                                tone="ghost"
                                shape="square"
                                icon={<MenuGlyph />}
                                label={labels.menu}
                                aria-haspopup="dialog"
                                aria-expanded={menuShown}
                                onClick={() => setMenu(true)}
                            />
                        )}
                        <div className="beyAppShell__header">{header}</div>
                        {hasAside && (
                            <Button
                                tone="ghost"
                                shape="square"
                                icon={<span className="beyAppShell__asideGlyph"><SidebarGlyph /></span>}
                                label={asideShown ? labels.hideAside : labels.showAside}
                                aria-haspopup={asideSheet ? "dialog" : undefined}
                                aria-expanded={asideShown}
                                aria-controls={asideSheet ? undefined : asideId}
                                onClick={toggleAside}
                            />
                        )}
                    </StickyBar>
                )}
                <main ref={main} id={mainId} tabIndex={-1} className="beyAppShell__main">
                    {children}
                </main>
            </div>
            {hasAside && !asideSheet && (
                <AsideColumn id={asideId} label={labels.aside} open={asideOpen}>{aside}</AsideColumn>
            )}
            {hasAside && asideSheet && (
                <Sheet open={sheetShown} onClose={() => setSheetOpen(false)} side="right" title={labels.aside}>
                    {aside}
                </Sheet>
            )}
        </div>
    );
}

/** Its own component, so the fold starts fresh each time the column comes back from the sheet. */
function AsideColumn({ id, label, open, children }: { id: string; label: string; open: boolean; children: ReactNode }) {
    const column = useRef<HTMLElement>(null);
    const startHidden = useCollapse(column, open, { axis: "width" });
    return (
        <aside ref={column} id={id} aria-label={label} hidden={startHidden} className="beyAppShell__aside">
            <div className="beyAppShell__asideInner">
                <div className="beyAppShell__asidePanel ui-content-container">{children}</div>
            </div>
        </aside>
    );
}
