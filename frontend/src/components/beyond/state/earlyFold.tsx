import type { CSSProperties, ReactNode } from "react";

import "./earlyFold.css";

const name = (step: number) => `--bey-fold-${step}`;

/** On the row's root while `!useHydrated()`: lets its items hear the copies in the EarlyFold inside it. */
export const foldScope = (steps: number) => ({ timelineScope: Array.from({ length: steps }, (_, i) => name(i)).join() }) as CSSProperties;

/** On an item: gone once the row does not fit without the items of the steps before it. */
export const foldAt = (step: number) => ({ "data-bey-fold": "", style: { animationTimeline: name(step) } as CSSProperties });

/** On the hidden box that holds the row's copies: it becomes what they are measured against. */
export const FOLD_PROBE = "beyEarlyFold__probe";

/** On the last copy in the row of them all: past the edge of the probe, the first step folds. */
export const foldEnd = { "data-bey-fold-end": "", style: { viewTimelineName: name(0) } as CSSProperties };

/** The More button, there once anything folds. */
export const FoldMore = ({ children }: { children: ReactNode }) => <span className="beyEarlyFold__more">{children}</span>;

export type EarlyFoldProps = {
    /** Copies of what each step folds, the first to go first. */
    steps: ReactNode[];
    /** Copies of what never folds, the More button with them. */
    rest: ReactNode;
    /** Something is folded already, so the first step asks a copy here too, not `foldEnd`. */
    folded?: boolean;
};

/** The copies a server-rendered row is folded by until script measures it. Goes inside the `FOLD_PROBE`. */
export function EarlyFold({ steps, rest, folded = false }: EarlyFoldProps) {
    let nest = rest;
    for (let i = steps.length - 1; i >= (folded ? 0 : 1); i--) {
        nest = (
            <span className="beyEarlyFold__rest" style={{ viewTimelineName: name(i) } as CSSProperties}>
                {nest}
                {steps[i]}
            </span>
        );
    }
    return nest;
}
