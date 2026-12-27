"use client";

import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type MouseEvent, type ReactNode, type Ref, type RefObject } from "react";

import { AnimatePresence, motion } from "../../animate/motion";
import type { AnimationName, SpringTuning } from "../../animate/presets";
import { POPOVER_SCALE, useSprings } from "../../animate/springs";
import { useEntrance } from "../../animate/useEntrance";
import { activeElement, ownerDocument, ownerWindow, tellMoved } from "../../dom";
import { renderIcon } from "../../icon/renderIcon";
import { CloseGlyph } from "../../icon/statusGlyphs";
import Portal from "../../overlay/Portal";
import { PortalTargetContext, useModalTarget } from "../../overlay/portalTarget";
import { useBackButtonDismiss } from "../../overlay/useBackButtonDismiss";
import type { FocusTarget } from "../../overlay/useFocusTrap";
import { useKeyboardInset } from "../../overlay/useKeyboardInset";
import { useModal } from "../../overlay/useModal";
import { DisabledContext } from "../../state/disabled";
import Button from "../button/Button";
import { cx, composing, mergeRef, isDev } from "../../utils";
import "./dialog.css";

export type DialogProps = {
    /** Shows it. Closing plays the exit before it unmounts. */
    open: boolean;
    /** Escape, a press on the backdrop or the close button. Close it from your own buttons too. */
    onClose: () => void;
    /** The heading, and the dialog's accessible name. Leave it out and pass aria-labelledby to name it by a heading of your own. */
    title?: ReactNode;
    /** Read after the title when the dialog opens. */
    description?: ReactNode;
    /** A tile before the title. An icon name resolved through the registry, or any node. */
    icon?: ReactNode;
    /** "alertdialog" for a question that interrupts, such as confirming a delete. */
    role?: "dialog" | "alertdialog";
    /** False keeps Escape and the backdrop from closing it, for a dialog that must be answered. */
    dismissible?: boolean;
    /** The browser or phone back button closes it, through a history entry it removes again when closed another way. Only while dismissible. Off by default: a link inside that navigates and then closes it would leave that entry behind. */
    closeOnBack?: boolean;
    /** An X at the top end that closes it, pinned there while long content scrolls, last in the tab order so focus starts on the
     *  content. Only while dismissible. */
    closeButton?: boolean;
    /** The close button's accessible name. */
    closeLabel?: string;
    /** Runs on a press on the backdrop, before it closes. preventDefault() keeps it open. */
    onBackdropClick?: (event: MouseEvent<HTMLDivElement>) => void;
    /** The card's width: 360, 440 or 640px, never past the screen. */
    size?: "sm" | "md" | "lg";
    /** How the card arrives and leaves. Left out, it blooms: grows a little in place. */
    animation?: AnimationName;
    /** The spring the card arrives on, over its own. It still leaves quickly. */
    spring?: SpringTuning;
    /** Takes focus on open. Defaults to the first focusable element, else the dialog itself. Focus a child already moved inside on mount stays put. */
    initialFocus?: RefObject<HTMLElement | null>;
    /** Takes focus back on close: an element, a ref or a function read then. Defaults to the element focused before it opened. */
    restoreFocus?: FocusTarget;
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "title" | "role" | "ref" | "children" | "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd">;

const noSubscribe = () => () => {};

// Popovers and lists built on AnchoredPanel hear Escape on document, after the dialog, so it looks for one first.
// A panel of another kind that does so carries data-bey-panel while it is open.
const OPEN_PANEL = ".beyAnchoredPanel, [data-bey-panel]";

// Portaled to the body, so no clipping or transformed ancestor can cut it off.
// Everything outside it is inert while it is open; floating children portal
// into its layer instead of the body, so a select list inside it still works.
// Inside an OverlayFrame it portals into the frame instead and is not modal.
function Dialog({
    open,
    onClose,
    title,
    description,
    icon,
    role = "dialog",
    dismissible = true,
    closeOnBack = false,
    closeButton = false,
    closeLabel = "Close",
    onBackdropClick,
    size = "md",
    animation,
    spring,
    initialFocus,
    restoreFocus,
    children,
    className,
    ref,
    ...rest
}: DialogProps) {
    const springs = useSprings();
    const entrance = useEntrance("Dialog", {
        initial: { opacity: 0, scale: 0.95 },
        animate: { opacity: 1, scale: 1 },
        // Leaves faster than it came, and without the overshoot.
        exit: { opacity: 0, scale: POPOVER_SCALE, transition: springs.popover },
        transition: springs.dialog,
    }, animation, spring);
    const titleId = useId();
    const descId = useId();
    const layerRef = useRef<HTMLDivElement>(null);
    const cardRef = useRef<HTMLDivElement | null>(null);
    const [layer, setLayer] = useState<HTMLDivElement | null>(null);
    // Kept until the close animation ends, so the portal outlives `open`.
    const [mounted, setMounted] = useState(open);
    if (open && !mounted) setMounted(true);
    // Each open mounts fresh children, even one that lands mid close and reuses the card.
    const [opens, setOpens] = useState(0);
    const [wasOpen, setWasOpen] = useState(false);
    if (open !== wasOpen) {
        setWasOpen(open);
        if (open) setOpens(opens + 1);
    }
    // A press that starts inside the card and ends on the backdrop is a drag, not a dismissal.
    const pressedBackdrop = useRef(false);
    // False on the server and while hydrating: a portal there breaks hydration.
    const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
    const { frame, to } = useModalTarget();
    const client = hydrated && to !== undefined;

    useModal(open && client && !frame, layerRef, cardRef, { onEscape: dismissible ? onClose : undefined, initialFocus, restoreFocus });
    useBackButtonDismiss(open && closeOnBack && dismissible, onClose);
    useKeyboardInset(open && client && !frame, layerRef);

    // Not modal in a frame, but Escape still closes it while focus is in it. On window, so a tooltip or menu inside goes first.
    useEffect(() => {
        if (!open || !frame || !dismissible) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented || composing(e) || activeElement(frame)?.closest(".beyDialog") !== layerRef.current) return;
            e.preventDefault();
            onClose();
        };
        const view = ownerWindow(frame);
        view.addEventListener("keydown", onKey);
        return () => view.removeEventListener("keydown", onKey);
    }, [open, frame, dismissible, onClose]);

    // Escape is taken on its way up, before the app's own document and window listeners, which then never see it.
    // Whatever is open inside still goes first. A key it leaves goes on to the window listeners above.
    const takeEscape = useCallback((e: KeyboardEvent) => {
        const node = layerRef.current;
        if (!open || !dismissible || !node || e.key !== "Escape" || e.defaultPrevented || composing(e)) return false;
        // Inert means a newer modal is open over it.
        if (node.closest("[inert]") || node.querySelector(OPEN_PANEL)) return false;
        if (frame && activeElement(node)?.closest(".beyDialog") !== node) return false;
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return true;
    }, [open, dismissible, frame, onClose]);

    // For focus lost to the body. On the root element, so everything in the page had its turn.
    useEffect(() => {
        if (!open || frame) return;
        const root = ownerDocument(layer).documentElement;
        root.addEventListener("keydown", takeEscape);
        return () => root.removeEventListener("keydown", takeEscape);
    }, [open, frame, layer, takeEscape]);

    const setLayerNode = useCallback((node: HTMLDivElement | null) => {
        layerRef.current = node;
        setLayer(node);
    }, []);

    const close = closeButton && dismissible;
    // The X sits in the card's corner whatever padding and gap an app gives the card, and gets its disc once content passes under it.
    useLayoutEffect(() => {
        const card = cardRef.current;
        if (!open || !close || !card) return;
        const view = ownerWindow(card);
        const measure = () => {
            const { paddingTop, paddingLeft, paddingRight, rowGap, direction } = view.getComputedStyle(card);
            card.style.setProperty("--bey-dialog-top", paddingTop);
            card.style.setProperty("--bey-dialog-end", direction === "rtl" ? paddingLeft : paddingRight);
            card.style.setProperty("--bey-dialog-gap", parseFloat(rowGap) ? rowGap : "0px");
        };
        const over = () => card.toggleAttribute("data-scrolled", card.scrollTop > 0);
        measure();
        over();
        const sizes = new view.ResizeObserver(measure);
        sizes.observe(card);
        card.addEventListener("scroll", over, { passive: true });
        return () => {
            sizes.disconnect();
            card.removeEventListener("scroll", over);
        };
    }, [open, close, client, layer]);

    const setCard = useMemo(() => mergeRef(cardRef, ref), [ref]);

    const hasTitle = title !== undefined && title !== null;
    const labelledBy = rest["aria-labelledby"];
    const ariaLabel = rest["aria-label"];
    useEffect(() => {
        if (isDev && !hasTitle && !labelledBy && !ariaLabel) {
            console.warn("[Dialog] has no `title`, aria-labelledby or aria-label, so it is announced as an unnamed dialog.");
        }
    }, [hasTitle, labelledBy, ariaLabel]);

    if (!mounted || !client) return null;


    return (
        <Portal to={to}>
            <div
                ref={setLayerNode}
                className={open ? "beyDialog" : "beyDialog beyDialog--closing"}
                // The keys of everything inside bubble through here.
                // eslint-disable-next-line no-restricted-syntax
                onKeyDown={(e) => { if (takeEscape(e.nativeEvent)) e.stopPropagation(); }}
            >
                {/* A dialog written in a disabled Fieldset is not part of it, as for native controls. */}
                <DisabledContext.Provider value={false}>
                    <PortalTargetContext.Provider value={layer}>
                        <AnimatePresence onExitComplete={() => setMounted(false)}>
                            {open && (
                                <motion.div
                                    key="backdrop"
                                    className="beyDialog__backdrop"
                                    aria-hidden="true"
                                    onPointerDown={(e) => { pressedBackdrop.current = e.target === e.currentTarget; }}
                                    // Keeps focus in the card when the press does not close it.
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={(e) => {
                                        if (!pressedBackdrop.current || e.target !== e.currentTarget) return;
                                        onBackdropClick?.(e);
                                        if (dismissible && !e.defaultPrevented) onClose();
                                    }}
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    transition={springs.popover}
                                />
                            )}
                            {open && (
                                <motion.div
                                    key="card"
                                    {...rest}
                                    ref={setCard}
                                    role={role}
                                    aria-modal={frame ? undefined : "true"}
                                    aria-labelledby={labelledBy ?? (hasTitle ? titleId : undefined)}
                                    aria-describedby={cx(description && descId, rest["aria-describedby"]) || undefined}
                                    tabIndex={-1}
                                    className={cx("ui-content-container", "beyDialog__card", size !== "md" && `beyDialog__card--${size}`, close && "beyDialog__card--closable", "ui-text", className)}
                                    {...entrance}
                                    // For a panel or a tooltip opened in it on the way.
                                    onAnimationComplete={() => tellMoved(cardRef.current)}
                                >
                                    {(hasTitle || icon || description) && (
                                        <div className="beyDialog__head">
                                            {icon && (
                                                <span className="beyDialog__icon" aria-hidden="true">
                                                    {renderIcon(icon)}
                                                </span>
                                            )}
                                            <div className="beyDialog__heading">
                                                {hasTitle && <h2 id={titleId} className="beyDialog__title">{title}</h2>}
                                                {description && <p id={descId} className="beyDialog__description">{description}</p>}
                                            </div>
                                        </div>
                                    )}
                                    <Fragment key={opens}>{children}</Fragment>
                                    {/* Last in the tab order, so focus starts on the content. Pinned at the top end while the card scrolls. */}
                                    {close && (
                                        <div className="beyDialog__pin">
                                            <div className="beyDialog__pinned">
                                                <Button className="beyDialog__close" tone="ghost" shape="circle" size="sm" label={closeLabel} tooltip={false} icon={<CloseGlyph />} onClick={onClose} />
                                            </div>
                                        </div>
                                    )}
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </PortalTargetContext.Provider>
                </DisabledContext.Provider>
            </div>
        </Portal>
    );
}

export type DialogActionsProps = ComponentProps<"div">;

/** The button row, at the end of the dialog. Buttons share the width on a phone. */
function DialogActions({ className, ...rest }: DialogActionsProps) {
    return <div className={cx("beyDialog__actions", className)} {...rest} />;
}

export default Object.assign(Dialog, { Actions: DialogActions });
export { DialogActions };
