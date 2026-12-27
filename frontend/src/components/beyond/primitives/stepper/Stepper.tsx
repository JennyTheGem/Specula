"use client";

import { useId, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";

import { ownerWindow } from "../../dom";
import { AlertGlyph, CheckGlyph } from "../../icon/statusGlyphs";
import { useHydrated } from "../../state/useHydrated";
import { cx, useMergedRef } from "../../utils";
import { stepPosition, stepTitleId } from "./steps";
import "./stepper.css";

export type StepperStep = {
    id: string;
    title: ReactNode;
    /** A second line, like "Optional". Hidden in the compact row. */
    detail?: ReactNode;
    /** Done: the number gives way to a check. */
    complete?: boolean;
    /** Failed its check: an alert mark, read as having errors. */
    invalid?: boolean;
    /** With onStepSelect: the step cannot be picked. */
    disabled?: boolean;
};

export type StepperProps = {
    /** Each with id, title, and optional detail, complete, invalid and disabled. */
    steps: StepperStep[];
    /** The current step's id, marked with aria-current="step". */
    current: string;
    /** Every step becomes a button. The current one does nothing, and keeps focus after a pick. */
    onStepSelect?: (id: string) => void;
    /** auto: a row with titles while they fit, else compact. compact: numbers only, the current title under them. */
    orientation?: "auto" | "horizontal" | "vertical" | "compact";
    /** false drops the title and position under the compact row, for numbers only. Titles stay in each step's name. */
    caption?: boolean;
    /** Names the list. */
    label?: string;
    /** Read after a done step's title. */
    completeLabel?: string;
    /** Read after the title of a step with errors. */
    invalidLabel?: string;
    /** The position under the compact row, such as Step 2 of 4. */
    positionLabel?: (step: number, total: number) => string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "ref">;

export default function Stepper({
    steps,
    current,
    onStepSelect,
    orientation = "auto",
    caption = true,
    label = "Progress",
    completeLabel = "completed",
    invalidLabel = "has errors",
    positionLabel = stepPosition,
    className,
    ref,
    ...rest
}: StepperProps) {
    const uid = useId();
    const base = rest.id ?? uid;
    const box = useRef<HTMLDivElement>(null);
    const setBox = useMergedRef(box, ref);
    const at = steps.findIndex((s) => s.id === current);

    // Before script runs, the stylesheet picks the layout from a hidden row of the titles.
    const early = !useHydrated() && orientation === "auto";

    // auto: lay the row out with titles, and go compact when any title is cut.
    const [compact, setCompact] = useState(false);
    const shape = steps.map((s) => s.id).join();
    useLayoutEffect(() => {
        const root = box.current;
        if (orientation !== "auto" || early || !root) return;
        const fit = () => {
            // Flipped and restored before anything paints, so React's attribute stays true.
            const was = root.dataset.layout;
            root.dataset.layout = "row";
            const cut = [...root.querySelectorAll<HTMLElement>(".beyStepper__title")].some((t) => t.scrollWidth > t.clientWidth + 1);
            if (was) root.dataset.layout = was;
            setCompact(cut);
        };
        fit();
        // Next frame: changing layout inside the observer's own callback loops it.
        let frame = 0;
        const view = ownerWindow(root);
        const later = () => {
            view.cancelAnimationFrame(frame);
            // reduce-motion: fits the layout after a resize, nothing moves
            frame = view.requestAnimationFrame(fit);
        };
        const watch = new view.ResizeObserver(later);
        watch.observe(root);
        // A title that changes text, like after a language switch, keeps its box.
        const text = new MutationObserver(later);
        const list = root.querySelector(".beyStepper__list");
        if (list) text.observe(list, { subtree: true, childList: true, characterData: true });
        return () => {
            view.cancelAnimationFrame(frame);
            watch.disconnect();
            text.disconnect();
        };
    }, [orientation, shape, early]);
    const layout = orientation === "vertical" ? "column" : orientation === "compact" || (orientation === "auto" && compact) ? "compact" : "row";

    return (
        <div {...rest} id={base} ref={setBox} className={cx("beyStepper", className)} data-layout={layout} data-early={early || undefined}>
            {early && (
                <div className="beyStepper__probe ui-text" aria-hidden="true">
                    <div className="beyStepper__probeRow">{steps.map((step) => <span key={step.id}>{step.title}</span>)}</div>
                </div>
            )}
            <ol className="beyStepper__list" aria-label={label}>
                {steps.map((step, i) => {
                    const here = i === at;
                    const state = step.invalid ? "invalid" : step.complete ? "complete" : "upcoming";
                    const said = step.invalid ? invalidLabel : step.complete ? completeLabel : "";
                    const body = (
                        <>
                            {/* The number stays in the name: the compact row shows nothing else. */}
                            <span className="beyStepper__marker">
                                {step.invalid ? <AlertGlyph /> : step.complete ? <CheckGlyph /> : i + 1}
                            </span>{" "}
                            <span className="beyStepper__text">
                                <span id={stepTitleId(base, i)} className="beyStepper__title">{step.title}</span>
                                {step.detail != null && <span className="beyStepper__detail">{step.detail}</span>}
                                {said && <span className="sr-only">, {said}</span>}
                            </span>
                        </>
                    );
                    return (
                        <li
                            key={step.id}
                            className="beyStepper__step"
                            data-state={state}
                            data-line={step.complete && !step.invalid ? "lit" : undefined}
                            data-current={here || undefined}
                        >
                            {/* The current step stays a button that does nothing, so the one just picked keeps focus. */}
                            {onStepSelect ? (
                                <button
                                    type="button"
                                    className={cx("beyStepper__target", "ui-text", step.disabled && !here && "deactive")}
                                    disabled={step.disabled && !here}
                                    aria-current={here ? "step" : undefined}
                                    onClick={here ? undefined : () => onStepSelect(step.id)}
                                >
                                    {body}
                                </button>
                            ) : (
                                <span className="beyStepper__target ui-text" aria-current={here ? "step" : undefined}>{body}</span>
                            )}
                        </li>
                    );
                })}
            </ol>
            {caption && at >= 0 && (
                <p className="beyStepper__caption ui-text" aria-hidden="true">
                    <span className="beyStepper__captionTitle">{steps[at].title}</span>
                    <span className="beyStepper__captionPosition">{positionLabel(at + 1, steps.length)}</span>
                </p>
            )}
        </div>
    );
}
