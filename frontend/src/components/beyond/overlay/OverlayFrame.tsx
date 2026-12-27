"use client";

import { useMemo, useState, type ComponentProps } from "react";

import { cx } from "../utils";
import { FRAME_CLASS, PortalTargetContext } from "./portalTarget";

export type OverlayFrameProps = ComponentProps<"div">;

/**
 * A box that tooltips, menus, popovers and dialogs inside it stay in: they portal
 * into it, place against its edges and are clipped by it. A dialog in a frame is
 * not modal: the page stays live and focus is not trapped. For previews, a pane
 * of a larger app, or a held-open demo.
 *
 * Give it a size: what floats inside it takes no room.
 */
export default function OverlayFrame({ className, ref, children, ...rest }: OverlayFrameProps) {
    const [node, setNode] = useState<HTMLDivElement | null>(null);
    const setRef = useMemo(
        () => (el: HTMLDivElement | null) => {
            setNode(el);
            if (typeof ref === "function") ref(el);
            else if (ref) ref.current = el;
        },
        [ref],
    );
    return (
        <div {...rest} ref={setRef} className={cx(FRAME_CLASS, className)}>
            {/* Rendered once the node exists, so nothing portals to the body first and then moves. */}
            {node && <PortalTargetContext.Provider value={node}>{children}</PortalTargetContext.Provider>}
        </div>
    );
}
