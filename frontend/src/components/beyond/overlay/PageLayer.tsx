"use client";

import { useState, type ReactNode } from "react";

import { PortalTargetContext } from "./portalTarget";

/**
 * Keeps what opens over the page inside this part of the document, dialogs and sheets too, so the
 * tokens set around it reach them. They stay modal. For a wrapper that gives a whole page its look.
 */
export default function PageLayer({ children }: { children?: ReactNode }) {
    const [node, setNode] = useState<HTMLDivElement | null>(null);
    // The page is drawn at once, on the server too: only what opens over it waits for the node.
    return (
        <>
            <PortalTargetContext.Provider value={node ?? undefined}>{children}</PortalTargetContext.Provider>
            <div ref={setNode} data-bey-page-layer="" style={{ display: "contents" }} />
        </>
    );
}
