"use client";

import { useMemo, useRef, type ComponentProps, type CSSProperties, type ReactNode, type Ref } from "react";

import { cx, mergeRef } from "../../utils";
import { useScrolledPast } from "./useScrolledPast";
import { useStandIn, type StandInTarget } from "./useStandIn";
import "./stickyBar.css";

export type StickyBarProps = {
    /** The edge it sticks to. Default "top". */
    edge?: "top" | "bottom";
    /** The element. Defaults to header at the top and footer at the bottom. */
    as?: "header" | "footer" | "div";
    /** Pixels from the edge it sticks at, to sit under another bar. It sticks 1px past that line, so a stuck bar is clipped there
     *  and can tell it is stuck. */
    offset?: number;
    /** Pads by the notch and home indicator insets, for a bar on the screen's edge. Default true. */
    safeArea?: boolean;
    /** "scroll" shows the surface once content scrolls under the bar, "solid" keeps an opaque one there. Default "scroll". */
    surface?: "scroll" | "solid";
    ref?: Ref<HTMLElement>;
} & Omit<ComponentProps<"div">, "ref">;

/** A header or footer that sticks to its scroll container, with a surface once content scrolls under it or a solid one at all times. */
function StickyBar({ edge = "top", as, offset = 0, safeArea = true, surface = "scroll", className, style, children, ref, ...rest }: StickyBarProps) {
    const own = useRef<HTMLElement>(null);
    const setRef = useMemo(() => mergeRef(own, ref), [ref]);
    const stuck = useScrolledPast(own, edge, offset);
    const Tag = (as ?? (edge === "top" ? "header" : "footer")) as "div";

    return (
        <Tag
            {...rest}
            ref={setRef as Ref<HTMLDivElement>}
            className={cx("beySticky", className)}
            data-edge={edge}
            data-stuck={stuck || undefined}
            data-safe-area={safeArea || undefined}
            data-surface={surface === "solid" ? surface : undefined}
            style={{ "--bey-sticky-offset": `${offset}px`, ...style } as CSSProperties}
        >
            <span className="beySticky__surface ui-content-container" aria-hidden="true" />
            {children}
        </Tag>
    );
}

export type StickyTitleProps = {
    /** The page's big title: a ref to it, or its id when it lives in another component. */
    target: StandInTarget;
    /** The small title, usually the big one's text. */
    children: ReactNode;
    ref?: Ref<HTMLSpanElement>;
} & Omit<ComponentProps<"span">, "ref">;

/** The page's title at bar size. Slides up and fades in with the scroll once the big one has gone under the bar, and leaves the same way. */
function StickyTitle({ target, className, children, ref, ...rest }: StickyTitleProps) {
    const own = useRef<HTMLSpanElement>(null);
    const setRef = useMemo(() => mergeRef(own, ref), [ref]);
    useStandIn(own, target);
    return (
        // Hidden from assistive tech: the big title already names the page.
        <span {...rest} ref={setRef} className={cx("beySticky__title", className)} aria-hidden="true">
            <span className="beySticky__titleText">{children}</span>
        </span>
    );
}

StickyBar.Title = StickyTitle;

export default StickyBar;
export { StickyTitle };
