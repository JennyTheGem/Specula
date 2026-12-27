"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from "react";

import { keyboardFocus, usePageHidden } from "../../animate/loopGate";
import { AnimatePresence, animate, motion, motionValue, type PanInfo } from "../../animate/motion";
import { heading, rubberband, unrubberband } from "../../animate/release";
import type { AnimationName, SpringTuning } from "../../animate/presets";
import { useSprings } from "../../animate/springs";
import { useEntrance } from "../../animate/useEntrance";
import { usePopRoot } from "../../animate/usePopRoot";
import { activeElement, isHTMLElement, ownerWindow } from "../../dom";
import { AlertGlyph, CheckGlyph, CloseGlyph, InfoGlyph, WarningGlyph } from "../../icon/statusGlyphs";
import { BREAKPOINTS, useMedia } from "../../media/useBreakpoint";
import { useKeyboardInset } from "../../overlay/useKeyboardInset";
import Portal from "../../overlay/Portal";
import { announce } from "../../state/announce";
import { useFocusShortcut } from "../../keys/shortcuts";
import { usePlaceMark } from "../../useOwnerDocument";
import { cx, mergeRef } from "../../utils";
import { TOAST_DURATIONS, getToasts, registerHost, subscribe, toast, type ToastEntry, type ToastVariant } from "./toastQueue";
import { useToastTimer } from "./useToastTimer";
import "./toast.css";

// A glyph as well as a colour, so the variant never rests on colour alone.
const Spinner = () => <span className="beySpinner" />;
const GLYPHS: Record<ToastVariant, () => ReactNode> = { success: CheckGlyph, error: AlertGlyph, info: InfoGlyph, warning: WarningGlyph, loading: Spinner };

const moreLabel = (count: number) => `${count} more`;

type BodyProps = {
    variant: ToastVariant;
    message: ReactNode;
    actionLabel?: string;
    onAction?: (e: MouseEvent) => void;
    queued: number;
    queuedLabel: (count: number) => string;
    onClose?: (e: MouseEvent) => void;
    closeLabel: string;
};

// Capture, so a press on a button never starts a swipe of the toast.
const keepPress = (e: { stopPropagation: () => void }) => e.stopPropagation();

function ToastBody({ variant, message, actionLabel, onAction, queued, queuedLabel, onClose, closeLabel }: BodyProps) {
    const Glyph = GLYPHS[variant];
    return (
        <>
            <span className="beyToast__glyph" aria-hidden="true">
                <Glyph />
            </span>
            <span className="beyToast__message">{message}</span>
            {actionLabel && (
                <button
                    type="button"
                    className="beyToast__action"
                    onClick={onAction}
                    onPointerDownCapture={keepPress}
                >
                    {actionLabel}
                </button>
            )}
            {queued > 0 && (
                <span className="beyToast__queued">
                    <span aria-hidden="true">+{queued}</span>
                    <span className="sr-only">{queuedLabel(queued)}</span>
                </span>
            )}
            {onClose && (
                <button type="button" className="beyToast__close" aria-label={closeLabel} onClick={onClose} onPointerDownCapture={keepPress}>
                    <CloseGlyph />
                </button>
            )}
        </>
    );
}

export type ToastProps = {
    /** The glyph and its colour. Loading shows a spinner. */
    variant?: ToastVariant;
    /** The text. */
    message: ReactNode;
    /** The text of a button after the message. */
    actionLabel?: string;
    /** Called when the button after the message is pressed. */
    onAction?: () => void;
    /** How many wait behind it, drawn as +N. */
    queued?: number;
    /** The +N badge for a screen reader. */
    queuedLabel?: (count: number) => string;
    /** Shows a close button that calls it. */
    onClose?: () => void;
    /** Name of the close button. */
    closeLabel?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "ref">;

/** One toast drawn in place, with no queue, timer or motion. For previews and custom layouts. */
export default function Toast({ variant = "info", message, actionLabel, onAction, queued = 0, queuedLabel = moreLabel, onClose, closeLabel = "Dismiss", className, ...rest }: ToastProps) {
    return (
        <div {...rest} className={cx("ui-content-container", "beyToast", "ui-text", className)}>
            <div className="beyToast__body" data-variant={variant}>
                <ToastBody variant={variant} message={message} actionLabel={actionLabel} onAction={onAction} queued={queued} queuedLabel={queuedLabel} onClose={onClose} closeLabel={closeLabel} />
            </div>
        </div>
    );
}

export type ToastHostProps = {
    /** Time on screen in ms per variant, over TOAST_DURATIONS. 0 stays until dismissed. A toast's own duration wins. */
    durations?: Partial<Record<ToastVariant, number>>;
    /**
     * Holds the timer once the page saw no input for this many ms, so nothing is missed while someone is away.
     * Off by default: someone who only watches the screen would keep the toast until they touch something.
     */
    idleAfter?: number;
    /** Moves focus to the toast's action, or to the toast when it has no button for one: "F8", or a combination like "mod+j". null turns it off. */
    hotkey?: string | null;
    /** What ShortcutHelp lists the hotkey as while a toast shows. "" leaves it out. */
    hotkeyLabel?: string;
    /** Announced after a toast that has an action. Defaults to naming the hotkey. */
    reachLabel?: string;
    /** Reads the +N badge to a screen reader. */
    queuedLabel?: (count: number) => string;
    /** Shows a close button on every toast. It only closes, it never runs the action. Escape, a press and a swipe still close it too. */
    closable?: boolean;
    /** Name of the close button. */
    closeLabel?: string;
    /** Which edge it shows at, centred. "auto" is the bottom on a phone and the top otherwise. */
    position?: "top" | "bottom" | "auto";
    /** How the pill arrives and leaves. Left out, it comes from its edge, growing. A swipe always throws it back out over its edge. */
    animation?: AnimationName;
    /** The spring the pill arrives on, over its own. It still leaves quickly. */
    spring?: SpringTuning;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "ref" | "role" | "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd">;

type Fling = { y: number; velocity: number };

// How far off its place it comes from and goes back to, toward its edge.
const RISE = 56;
// How far toward its edge a release has to be heading to dismiss.
const SWIPE = 28;
// How far a pull away from the edge can ever stretch.
const PULL = 80;
const PHONE = `(max-width: ${BREAKPOINTS.tablet - 0.02}px)`;

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

const announced = new WeakSet<ToastEntry>();
const noSubscribe = () => () => {};

/**
 * Shows toast() calls: one pill at the top or bottom centre, the newest on screen and the
 * rest waiting behind it. Mount once, near the root.
 */
export function ToastHost({ durations, idleAfter = 0, hotkey = "F8", hotkeyLabel = "Go to the notification", reachLabel, queuedLabel = moreLabel, closable = false, closeLabel = "Dismiss", position = "top", animation, spring, className, style, ref, onClick, onKeyDown: onKeyDownProp, onFocus: onFocusProp, onBlur: onBlurProp, onPointerDown, onPointerEnter, onPointerLeave, ...rest }: ToastHostProps) {
    const toasts = useSyncExternalStore(subscribe, getToasts, getToasts);
    const active: ToastEntry | undefined = toasts[0];
    const springs = useSprings();
    // False on the server and while hydrating: a portal there breaks hydration.
    const client = useSyncExternalStore(noSubscribe, () => true, () => false);
    const pill = useRef<HTMLDivElement>(null);
    const popRoot = usePopRoot(pill);
    const hidden = usePageHidden(pill);
    const setPill = useMemo(() => mergeRef(pill, ref), [ref]);
    const [y] = useState(() => motionValue(0));
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const [held, setHeld] = useState(false);
    // The arrival is over, or a press cut it short: what follows is back on the pill's own spring.
    const [landed, setLanded] = useState(false);
    const [fling, setFling] = useState<Fling | null>(null);
    const phone = useMedia(PHONE);
    const atBottom = position === "bottom" || (position === "auto" && phone);
    // 1 when its edge is below it, -1 above.
    const edge = atBottom ? 1 : -1;
    // True until the pill has left, so it does not drop behind the keyboard while it leaves.
    const [mounted, setMounted] = useState(false);
    if (client && active && !mounted) setMounted(true);
    useKeyboardInset(atBottom && mounted, pill);
    const gesture = useRef({ from: 0, moved: false });
    const returnTo = useRef<HTMLElement | null>(null);

    // The pill can leave from under the pointer or focus without a leave or blur event.
    if (!active && (hovered || focused || held)) {
        setHovered(false);
        setFocused(false);
        setHeld(false);
    }
    if (active && fling) setFling(null);
    if (!active && landed) setLanded(false);

    const entrance = useEntrance("ToastHost", springs.reduceMotion
        ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { ...springs.notch, layout: springs.settle } }
        : {
            initial: { opacity: 0, y: edge * RISE, scale: 0.85 },
            animate: { opacity: 1, y: 0, scale: 1 },
            // Back the way it came, quicker.
            exit: { opacity: 0, y: edge * RISE, scale: 0.85, transition: springs.exit },
            transition: { ...springs.notch, layout: springs.settle },
        }, animation, landed ? undefined : spring);

    useEffect(registerHost, []);

    const duration = active ? (active.duration ?? durations?.[active.variant] ?? TOAST_DURATIONS[active.variant]) : 0;
    // The pill is only there with a toast, and by then the user may be away already.
    const [place, mark] = usePlaceMark();
    // Nothing times out while it is being read, held or cannot be seen (WCAG 2.2.1).
    useToastTimer(active, duration, hovered || focused || held || hidden, idleAfter, place);

    // Its action first: Enter on the pill itself only closes. Found by id, a leaving toast still has its button.
    const target = () => {
        const [now] = getToasts();
        if (!now) return null;
        const button = now.action && now.actionLabel ? pill.current?.querySelector<HTMLElement>(`[data-toast="${now.id}"] .beyToast__action`) : null;
        return button ?? pill.current;
    };
    const keys = useFocusShortcut(hotkey, pill, { label: hotkeyLabel, listed: !!active, find: target });
    const reach = reachLabel ?? (keys ? `Press ${keys} to reach it.` : "");

    // Once per toast, the first time it is on screen. The pill itself stays silent.
    useEffect(() => {
        if (!active || announced.has(active)) return;
        announced.add(active);
        const parts = [active.message, ...(active.action ? [active.actionLabel, reach] : [])].filter(Boolean) as string[];
        announce(parts.map(sentence).join(" "), active.variant === "error" ? "assertive" : "polite", pill.current);
    }, [active, reach]);

    // Focus in a leaving body or pill would drop to the page: the pill takes it while a toast is left, then it goes back.
    useEffect(() => {
        const el = pill.current;
        const focus = activeElement(el);
        const inside = !!el?.contains(focus);
        if (active) {
            // An update in place keeps its button, and the focus on it.
            if (inside && el !== focus && !focus?.closest(`[data-toast="${active.id}"]`)) el?.focus();
            return;
        }
        if (inside && returnTo.current?.isConnected) returnTo.current.focus();
        returnTo.current = null;
    }, [active]);

    if (!client) return null;

    // A leaving pill keeps its last handlers, so each one checks it is still the toast on screen.
    const current = () => Boolean(active) && getToasts()[0] === active;

    const close = () => {
        if (!active || !current()) return;
        toast.dismiss(active.id);
    };

    // With a labelled action the button is the only way to run it, so a press on the pill only closes.
    const activate = () => {
        if (!current()) return;
        if (!active?.actionLabel) active?.action?.();
        close();
    };

    const runAction = (e: MouseEvent) => {
        e.stopPropagation();
        if (!current()) return;
        active?.action?.();
        close();
    };

    // Closes only: a press on the pill would also run an action that has no button.
    const closeNow = (e: MouseEvent) => {
        e.stopPropagation();
        close();
    };

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        onKeyDownProp?.(e);
        if (e.defaultPrevented) return;
        if (e.key === "Escape") {
            e.preventDefault();
            close();
        } else if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) {
            // Only the pill itself: Enter on the action button stays the button's.
            e.preventDefault();
            activate();
        }
    };

    const onFocus = (e: FocusEvent<HTMLDivElement>) => {
        onFocusProp?.(e);
        const from = e.relatedTarget;
        // No relatedTarget is the window coming back, which keeps the element focus came from.
        if (isHTMLElement(from) && !e.currentTarget.contains(from)) returnTo.current = from;
        // Only keyboard focus holds the timer: a mouse press leaves focus on the pill after it closes one.
        setFocused(keyboardFocus(e.target));
    };

    const onBlur = (e: FocusEvent<HTMLDivElement>) => {
        onBlurProp?.(e);
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
    };

    // Grabbed mid flight, it stops where it is and follows from there.
    const onPanStart = () => {
        y.stop();
        const at = y.get();
        const pull = -edge * at;
        gesture.current = { from: pull > 0 && pull < PULL ? -edge * unrubberband(pull, PULL) : at, moved: true };
        setHeld(true);
    };

    const onPan = (_: PointerEvent, info: PanInfo) => {
        const next = gesture.current.from + info.offset.y;
        const pull = -edge * next;
        y.set(pull > 0 ? -edge * rubberband(pull, PULL) : next);
    };

    const onPanEnd = () => {
        setHeld(false);
        const at = y.get();
        const velocity = y.getVelocity();
        const gone = current() && edge * heading(at, velocity) > SWIPE;
        if (gone && toasts.length === 1 && pill.current) {
            // Clear of its edge, carried by the flick.
            const box = pill.current.getBoundingClientRect();
            const clear = atBottom ? ownerWindow(pill.current).innerHeight - box.top : box.bottom;
            setFling({ y: at + edge * (clear + 16), velocity });
            close();
            return;
        }
        if (gone) close();
        animate(y, 0, { ...springs.release, velocity });
    };

    const { initial, animate: shown, exit, ...pillMotion } = entrance;
    const variants = {
        hidden: initial,
        shown,
        // A swipe leaves at the flick's speed.
        leave: (f: Fling | null) => (f && !springs.reduceMotion
            ? { opacity: 0, y: f.y, transition: { y: { ...springs.release, velocity: f.velocity }, opacity: springs.exit } }
            : exit),
    };

    return (
        <>
            {mark}
            <Portal>
                <AnimatePresence custom={fling} onExitComplete={() => setMounted(false)}>
                    {active && (
                        // One element for every toast, so a swap morphs the pill in place instead of replaying its entrance.
                        <motion.div
                            {...rest}
                            key="pill"
                            ref={setPill}
                            layout
                            // A status, which a modal leaves interactive. Off, so only the announcer speaks.
                            role="status"
                            aria-live="off"
                            aria-keyshortcuts={keys}
                            tabIndex={0}
                            className={cx("ui-content-container", "beyToast", "beyToast--floating", atBottom && "beyToast--bottom", "ui-text", className)}
                            style={{ ...style, y }}
                            variants={variants}
                            initial="hidden"
                            animate="shown"
                            exit="leave"
                            {...pillMotion}
                            // Answers the press at once, before it is known to be a tap or a swipe.
                            whileTap={springs.reduceMotion ? undefined : { scale: 0.98, ...(spring && { transition: springs.notch }) }}
                            {...(spring && { onTapStart: () => setLanded(true), onAnimationComplete: () => setLanded(true) })}
                            onPanStart={onPanStart}
                            onPan={onPan}
                            onPanEnd={onPanEnd}
                            onPointerDown={(e) => {
                                onPointerDown?.(e);
                                gesture.current.moved = false;
                            }}
                            onClick={(e) => {
                                onClick?.(e);
                                if (!gesture.current.moved) activate();
                            }}
                            onKeyDown={onKeyDown}
                            onFocus={onFocus}
                            onBlur={onBlur}
                            onPointerEnter={(e) => {
                                onPointerEnter?.(e);
                                setHovered(true);
                            }}
                            onPointerLeave={(e) => {
                                onPointerLeave?.(e);
                                setHovered(false);
                            }}
                        >
                            <AnimatePresence mode="popLayout" root={popRoot} initial={false}>
                                <motion.div
                                    key={active.id}
                                    layout
                                    className="beyToast__body"
                                    data-toast={active.id}
                                    data-variant={active.variant}
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0, transition: springs.exit }}
                                    transition={{ ...springs.popover, layout: springs.settle }}
                                >
                                    <ToastBody
                                        variant={active.variant}
                                        message={active.message}
                                        actionLabel={active.action ? active.actionLabel : undefined}
                                        onAction={runAction}
                                        queued={toasts.length - 1}
                                        queuedLabel={queuedLabel}
                                        onClose={closable ? closeNow : undefined}
                                        closeLabel={closeLabel}
                                    />
                                </motion.div>
                            </AnimatePresence>
                        </motion.div>
                    )}
                </AnimatePresence>
            </Portal>
        </>
    );
}
