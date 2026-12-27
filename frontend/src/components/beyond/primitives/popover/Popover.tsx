"use client";

import {
    Children,
    cloneElement,
    createContext,
    isValidElement,
    useContext,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
    type ComponentProps,
    type MouseEvent,
    type ReactElement,
    type ReactNode,
    type Ref,
    type RefObject,
} from "react";

import { animationOf, type AnimationName, type SpringTuning } from "../../animate/presets";
import AnchoredPanel from "../anchoredPanel/AnchoredPanel";
import Button, { type ButtonProps } from "../button/Button";
import Sheet from "../sheet/Sheet";
import { CloseGlyph } from "../../icon/statusGlyphs";
import { useMedia } from "../../media/useBreakpoint";
import type { Align, PlaceSide } from "../../position/popoverPosition";
import { useControllableState } from "../../state/useControllableState";
import { cx, isDev } from "../../utils";
import "./popover.css";

// A phone: a bottom sheet is in reach of the thumb, a panel by the trigger often is not.
const PHONE = "(max-width: 640px) and (pointer: coarse)";

// A trigger that is off or working never opens.
const inert = (el: Element) => el.matches(':disabled, [aria-disabled="true"], [aria-busy="true"]');

type PopoverContextValue = {
    open: boolean;
    setOpen: (open: boolean) => void;
    trigger: RefObject<HTMLElement | null>;
    anchor: RefObject<HTMLElement | null>;
    offset: number;
    contentId: string;
    side: PlaceSide;
    align: Align;
    sheet: boolean;
    animation?: AnimationName;
    spring?: SpringTuning;
};

const PopoverContext = createContext<PopoverContextValue | null>(null);

function usePopover(part: string) {
    const popover = useContext(PopoverContext);
    if (!popover) throw new Error(`[Popover] ${part} must sit inside <Popover>.`);
    return popover;
}

export type PopoverProps = {
    /** Controlled open state. Leave out to let the trigger drive it. */
    open?: boolean;
    /** Starts open, uncontrolled. */
    defaultOpen?: boolean;
    /** Called on every open and close: the trigger, Escape, an outside press, Tab out, Close. */
    onOpenChange?: (open: boolean) => void;
    /** The preferred side. Flips when the other side has more room. The inline sides follow the writing direction. */
    side?: PlaceSide;
    /** Where along the chosen side the panel lines up. */
    align?: Align;
    /** Place the panel against this element instead of the trigger. */
    anchor?: RefObject<HTMLElement | null>;
    /** Gap between the anchor and the panel, in px. */
    offset?: number;
    /** On a narrow touch screen: a bottom sheet, or the anchored panel. "sheet-always" is a sheet on every screen, for a layout the app already knows is compact. */
    mobile?: "sheet" | "anchored" | "sheet-always";
    /**
     * How the panel opens and closes. Left out, it blooms: grows out of its trigger. It never leaves the trigger, so `below`,
     * `above`, `start` and `end` all slide it out from the trigger's side. The bottom sheet on a phone keeps its own motion.
     */
    animation?: AnimationName;
    /** The spring the panel opens on, over its own. It still closes quickly. */
    spring?: SpringTuning;
    children?: ReactNode;
};

// Owns the open state and the ids. The content is an anchored panel, or a
// bottom sheet on a phone, chosen while closed so an open one never swaps.
function Popover({ open, defaultOpen = false, onOpenChange, side = "bottom", align = "center", anchor, offset = 8, mobile = "sheet", animation, spring, children }: PopoverProps) {
    const [shown, setOpen] = useControllableState({ value: open, defaultValue: defaultOpen, onChange: onOpenChange });
    const phone = useMedia(PHONE);
    const wanted = mobile === "sheet-always" || (mobile === "sheet" && phone);
    // A rotation with it open keeps the panel, and what is typed in it.
    const [sheet, setSheet] = useState(wanted);
    if (!shown && sheet !== wanted) setSheet(wanted);
    const name = animationOf(animation, "Popover");
    const trigger = useRef<HTMLElement | null>(null);
    const contentId = `${useId()}popover`;

    const value = useMemo<PopoverContextValue>(() => ({
        open: shown,
        setOpen,
        trigger,
        anchor: anchor ?? trigger,
        offset,
        contentId,
        side,
        align,
        sheet,
        animation: name,
        spring,
    }), [shown, setOpen, contentId, side, align, sheet, anchor, offset, name, spring]);

    return <PopoverContext.Provider value={value}>{children}</PopoverContext.Provider>;
}

export type PopoverTriggerProps = {
    /** Wires your own single child element instead of rendering a Button. Its click and ref still run. */
    asChild?: boolean;
} & Omit<ButtonProps, "asChild">;

type ChildProps = { onClick?: (event: MouseEvent<HTMLElement>) => void; ref?: unknown };

// Takes `unknown`, so the ref rules see a setter rather than a read during render.
function assign(ref: unknown, node: HTMLElement | null) {
    if (typeof ref === "function") ref(node);
    else if (ref) (ref as { current: HTMLElement | null }).current = node;
}

function PopoverTrigger({ asChild = false, children, onClick, ref, ...rest }: PopoverTriggerProps) {
    const popover = usePopover("Popover.Trigger");
    const child = asChild ? Children.only(children) : null;
    const theirs = isValidElement(child) ? (child.props as ChildProps) : undefined;
    const anchor: unknown = popover.trigger;
    const own: unknown = asChild ? theirs?.ref : ref;
    const setRef = (node: HTMLElement | null) => {
        assign(anchor, node);
        assign(own, node);
    };
    const wiring = {
        "aria-haspopup": "dialog",
        "aria-expanded": popover.open,
        "aria-controls": popover.open ? popover.contentId : undefined,
    } as const;
    // Open or not as a press began. A panel on another anchor counts that press as outside and
    // closes first, so the click toggles from this, or it would open again.
    const atPress = useRef<boolean | null>(null);
    const { open, trigger } = popover;
    useEffect(() => {
        const el = trigger.current;
        if (!el) return;
        const down = () => {
            atPress.current = open;
        };
        el.addEventListener("pointerdown", down);
        return () => el.removeEventListener("pointerdown", down);
    }, [open, trigger]);
    const toggle = (event: MouseEvent<HTMLElement>) => {
        const was = event.detail > 0 && atPress.current !== null ? atPress.current : popover.open;
        atPress.current = null;
        if (!event.defaultPrevented && !inert(event.currentTarget)) popover.setOpen(!was);
    };

    if (asChild) {
        if (!isValidElement(child)) return null;
        // The ref is only written on commit; the rule cannot see into cloneElement.
        // eslint-disable-next-line react-hooks/refs
        return cloneElement(child as ReactElement<Record<string, unknown>>, {
            ...rest,
            ...wiring,
            ref: setRef,
            onClick: (event: MouseEvent<HTMLElement>) => {
                void onClick?.(event);
                theirs?.onClick?.(event);
                toggle(event);
            },
        });
    }

    return (
        <Button
            {...rest}
            {...wiring}
            ref={setRef}
            onClick={(event) => {
                const result = onClick?.(event);
                toggle(event);
                return result;
            }}
        >
            {children}
        </Button>
    );
}

export type PopoverContentProps = {
    /** A heading at its top that names the dialog. */
    title?: ReactNode;
    /** Names it when there is no title. The sheet on a phone shows it as its heading. */
    label?: string;
    /** Controls at the end of the title row, such as Mark all read. On a phone they sit under the sheet's title. */
    actions?: ReactNode;
    /** Takes focus on open. Defaults to the first focusable element. */
    initialFocus?: RefObject<HTMLElement | null>;
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "title" | "role" | "id" | "ref" | "children" | "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd">;

function PopoverContent({ title, label, actions, initialFocus, children, className, ref, ...rest }: PopoverContentProps) {
    const popover = usePopover("Popover.Content");
    const titleId = useId();
    const named = title !== undefined || label !== undefined || rest["aria-label"] !== undefined || rest["aria-labelledby"] !== undefined;
    useEffect(() => {
        if (isDev && !named) console.warn("[Popover] Content has no title or label, so it is announced as an unnamed dialog.");
    }, [named]);
    const close = () => popover.setOpen(false);

    if (popover.sheet) {
        return (
            <Sheet
                {...rest}
                id={popover.contentId}
                ref={ref}
                open={popover.open}
                onClose={close}
                initialFocus={initialFocus}
                title={title ?? label ?? rest["aria-label"]}
                header={actions}
                className={cx("beyPopover", className)}
            >
                {children}
            </Sheet>
        );
    }

    return (
        <AnchoredPanel
            {...rest}
            id={popover.contentId}
            ref={ref}
            role="dialog"
            aria-labelledby={title !== undefined ? titleId : rest["aria-labelledby"]}
            aria-label={title !== undefined ? undefined : (label ?? rest["aria-label"])}
            open={popover.open}
            onOpenChange={popover.setOpen}
            anchor={popover.anchor}
            side={popover.side}
            align={popover.align}
            offset={popover.offset}
            width="auto"
            animation={popover.animation}
            spring={popover.spring}
            focusOnOpen
            initialFocus={initialFocus}
            className={cx("beyPopover", className)}
        >
            {actions != null ? (
                <div className="beyPopover__head">
                    {title !== undefined && <h2 id={titleId} className="beyPopover__title">{title}</h2>}
                    {actions}
                </div>
            ) : (
                title !== undefined && <h2 id={titleId} className="beyPopover__title">{title}</h2>
            )}
            {children}
        </AnchoredPanel>
    );
}

export type PopoverCloseProps = ButtonProps;

// With no children, an icon button named by `label`.
function PopoverClose({ children, label, icon, tone, onClick, ...rest }: PopoverCloseProps) {
    const popover = usePopover("Popover.Close");
    const bare = children === undefined;
    return (
        <Button
            {...rest}
            tone={tone ?? (bare ? "ghost" : undefined)}
            icon={icon ?? (bare ? <CloseGlyph /> : undefined)}
            label={label ?? (bare ? "Close" : undefined)}
            onClick={(event) => {
                const result = onClick?.(event);
                if (event.defaultPrevented) return result;
                // An async action closes once it succeeds, and stays open showing the error.
                if (result instanceof Promise) return result.then(() => popover.setOpen(false));
                popover.setOpen(false);
            }}
        >
            {children}
        </Button>
    );
}

export default Object.assign(Popover, { Trigger: PopoverTrigger, Content: PopoverContent, Close: PopoverClose });
export { PopoverTrigger, PopoverContent, PopoverClose };
