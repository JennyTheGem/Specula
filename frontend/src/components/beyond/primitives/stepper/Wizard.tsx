"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode, type Ref } from "react";

import { animate, motionValue, type Transition } from "../../animate/motion";
import { REDUCED, useSprings } from "../../animate/springs";
import { activeElement, focusLost } from "../../dom";
import { AlertGlyph } from "../../icon/statusGlyphs";
import { announce } from "../../state/announce";
import { isPromise, useStatus, type Status } from "../../state/status";
import { composing, cx, useMergedRef } from "../../utils";
import Button from "../button/Button";
import Stepper, { type StepperProps } from "./Stepper";
import { stepPosition, stepTitleId } from "./steps";
import { useStepTrack } from "./useStepTrack";

/** false or a message keeps the wizard on the step. Anything else lets it go on. */
export type WizardCheck = boolean | string | void;

export type WizardStep = {
    id: string;
    title: ReactNode;
    /** A second line in the stepper, like "Optional". */
    detail?: ReactNode;
    /** Takes the place of `detail` once the step passed, such as what was picked. */
    answer?: ReactNode;
    content: ReactNode;
    /** Adds a Skip button, which goes on without the check. A skipped step is not shown as done. */
    optional?: boolean;
    /** Runs before leaving forward. A promise shows Next loading until it settles. */
    validate?: () => WizardCheck | Promise<WizardCheck>;
};

export type WizardProps = {
    /** The steps in order. A visited step's panel stays mounted, so what was typed there is kept. */
    steps: WizardStep[];
    /** Runs on the last step's button once it and every step not passed yet pass their check. A promise shows it loading. `skipped` holds the ids of the steps passed over with Skip. */
    onFinish: (result: { skipped: string[] }) => void | Promise<unknown>;
    /** Fired after each move. */
    onStepChange?: (id: string) => void;
    /** Adds a Cancel button at the start of the row. */
    onCancel?: () => void;
    /** The stepper's layout. vertical puts it beside the panel while both fit. */
    orientation?: StepperProps["orientation"];
    /** A sideways swipe or mouse drag on the panel moves a step, forward with the same check as Next. Pick one and keep it: a change remounts the panels. */
    swipe?: boolean;
    /** Px of swipe that move a step. Default: a third of the panel's width, at most 160. */
    swipeThreshold?: number;
    /** Left and Right move a step while focus is on the panel, a heading in it, a step or the buttons. */
    arrowKeys?: boolean;
    /** Shown in place of the panel and the buttons once onFinish succeeded. The steps can no longer be picked then. */
    done?: ReactNode;
    /** Externally driven status of the Next or Finish button. success marks every step done. */
    status?: Status;
    /** Labels the back button. */
    backLabel?: string;
    /** Labels the next button. */
    nextLabel?: string;
    /** Labels the finish button. */
    finishLabel?: string;
    /** Labels the cancel button. */
    cancelLabel?: string;
    /** Labels the skip button. */
    skipLabel?: string;
    /** Shown as a skipped step's detail. */
    skippedLabel?: string;
    /** Announced when a check fails without a message of its own. */
    invalidLabel?: string;
    /** Announced when onFinish settles. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when onFinish fails. Set to an empty string to stay silent. */
    errorLabel?: string;
    /** Names the stepper's list. */
    stepsLabel?: string;
    /** The label for completion, passed on to the stepper. */
    completeLabel?: string;
    /** Read after the title of a step with errors. */
    stepInvalidLabel?: string;
    /** The position under the compact row and in each panel's name, such as Step 2 of 4. */
    positionLabel?: (step: number, total: number) => string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "ref">;

// How far a panel travels in from the side it came from.
const SHIFT = 24;
const FADE = (REDUCED as { opacity: Transition }).opacity;

const toggled = (all: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> => {
    if (all.has(id) === on) return all;
    const next = new Set(all);
    if (on) next.add(id);
    else next.delete(id);
    return next;
};

const passed = (result: WizardCheck) => result !== false && typeof result !== "string";

// A step by id, so steps added or removed before it never move the wizard. The index is the fallback once it is gone.
type Spot = { id: string; index: number };

export default function Wizard({
    steps,
    onFinish,
    onStepChange,
    onCancel,
    orientation = "auto",
    swipe = false,
    swipeThreshold,
    arrowKeys = false,
    done: donePanel,
    status,
    backLabel = "Back",
    nextLabel = "Next",
    finishLabel = "Finish",
    cancelLabel = "Cancel",
    skipLabel = "Skip",
    skippedLabel = "Skipped",
    invalidLabel = "Check this step before going on",
    successLabel = "Done",
    errorLabel = "Could not finish",
    stepsLabel,
    completeLabel,
    stepInvalidLabel,
    positionLabel = stepPosition,
    className,
    ref,
    onKeyDown,
    ...rest
}: WizardProps) {
    const uid = useId();
    const stepperId = `${uid}steps`;
    const springs = useSprings();
    const [spot, setSpot] = useState<Spot>(() => ({ id: steps[0]?.id, index: 0 }));
    const [reached, setReached] = useState<Spot>(spot);
    const [errors, setErrors] = useState<Record<string, string | true>>({});
    // Steps whose check passed, so a step added later is never shown done unchecked.
    const [passedIds, setPassedIds] = useState<ReadonlySet<string>>(() => new Set());
    const [skippedIds, setSkippedIds] = useState<ReadonlySet<string>>(() => new Set());
    const [checking, setChecking] = useState(false);
    const [finished, setFinished] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const setRoot = useMergedRef(root, ref);
    const finish = useStatus(undefined, { success: successLabel, error: errorLabel }, root);
    const body = useRef<HTMLDivElement>(null);
    const stage = useRef<HTMLDivElement>(null);
    const rail = useRef<HTMLDivElement>(null);
    const doneRef = useRef<HTMLDivElement>(null);
    const panels = useRef(new Map<string, HTMLDivElement>());
    // Where the shown panel sits, -1 to 1: it slides SHIFT px per unit and fades with the distance.
    const [offset] = useState(() => motionValue(0));
    // How many steps the user just moved, 0 for none, so the first render never steals focus.
    const moved = useRef(0);
    const live = useRef(true);
    useEffect(() => {
        live.current = true;
        return () => {
            live.current = false;
        };
    }, []);

    const find = (s: Spot) => {
        const i = steps.findIndex((step) => step.id === s.id);
        return i >= 0 ? i : Math.min(s.index, steps.length - 1);
    };
    const at = find(spot);
    const currentId = steps[at].id;
    const furthest = Math.max(find(reached), at);
    const last = at === steps.length - 1;
    // A running check always shows, even under an external status meant for Finish.
    const shown = checking ? "loading" : status ?? (last ? finish.status : undefined);
    const busy = shown === "loading";
    const allDone = finished || status === "success";
    // The done panel stands where one more step would.
    const over = donePanel != null && allDone;

    const setError = (id: string, error?: string | true) =>
        setErrors((all) => {
            const { [id]: _, ...others } = all;
            return error === undefined ? others : { ...others, [id]: error };
        });

    // Runs the step's check. A thrown or rejected check counts as failed, never as passed.
    const check = async (i: number) => {
        const step = steps[i];
        let result: WizardCheck;
        try {
            const out = step.validate?.();
            if (isPromise(out)) setChecking(true);
            result = await out;
        } catch {
            result = false;
        }
        if (!live.current) return false;
        setChecking(false);
        const ok = passed(result);
        setPassedIds((all) => toggled(all, step.id, ok));
        setSkippedIds((all) => toggled(all, step.id, false));
        if (ok) {
            setError(step.id);
            return true;
        }
        setError(step.id, typeof result === "string" ? result : true);
        announce(typeof result === "string" ? result : invalidLabel, "polite", root.current);
        return false;
    };

    const move = (to: number) => {
        const next = { id: steps[to].id, index: to };
        moved.current = to - at;
        setSpot(next);
        if (to > furthest) setReached(next);
        setFinished(false);
        onStepChange?.(steps[to].id);
    };

    // Back is free. Forward checks every step on the way and stops on the first that fails.
    const go = async (to: number) => {
        if (busy || to === at || to < 0 || to >= steps.length) return;
        if (to < at) return move(to);
        for (let i = at; i < to; i++) {
            if (i !== at && skippedIds.has(steps[i].id)) continue;
            if (!(await check(i))) {
                if (live.current && i !== at) move(i);
                return;
            }
        }
        if (live.current) move(to);
    };

    // Finish checks the last step and every step not passed yet, like one added after it was left.
    const done = async (skipping = false) => {
        if (busy) return;
        const skipped = toggled(skippedIds, currentId, skipping);
        for (let i = 0; i <= at; i++) {
            const { id } = steps[i];
            if (skipped.has(id) || (i !== at && passedIds.has(id))) continue;
            if (!(await check(i))) {
                if (live.current && i !== at) move(i);
                return;
            }
        }
        if (!live.current) return;
        let result: unknown;
        try {
            result = onFinish({ skipped: steps.filter((s) => skipped.has(s.id)).map((s) => s.id) });
        } catch (error) {
            // Shown as failed, and still reported.
            console.error(error);
            result = Promise.reject(error);
        }
        if (!finish.observe(result)) return setFinished(true);
        (result as Promise<unknown>).then(() => live.current && setFinished(true), () => {});
    };

    // On without the check.
    const skip = () => {
        if (busy) return;
        setSkippedIds((all) => toggled(all, currentId, true));
        setPassedIds((all) => toggled(all, currentId, false));
        setError(currentId);
        if (last) void done(true);
        else move(at + 1);
    };

    const slide = useStepTrack({
        on: swipe,
        threshold: swipeThreshold,
        body,
        stage,
        rail,
        index: over ? steps.length : at,
        count: steps.length + 1,
        panelAt: (i) => (i === steps.length ? doneRef.current : panels.current.get(steps[i]?.id)),
        lit: (i) => i in steps && passedIds.has(steps[i].id) && !errors[steps[i].id],
        canStart: !busy && !over,
        canBack: at > 0,
        canNext: !last,
        onGo: (way) => void go(at + way),
    });

    // The new panel takes focus, so a screen reader hears where it landed, and slides in from the side it came from.
    // It starts from where the last slide is now, so a quick Next then Back turns around instead of jumping.
    const wasOver = useRef(over);
    useLayoutEffect(() => {
        const finishing = over && !wasOver.current;
        wasOver.current = over;
        const by = finishing ? 1 : moved.current;
        const panel = over ? doneRef.current : panels.current.get(currentId);
        if (!by || !panel) return;
        moved.current = 0;
        // A check or onFinish may have taken a while: focus the user moved elsewhere stays there. A box around the
        // wizard, such as a dialog's card, is not elsewhere.
        const el = activeElement(panel);
        if (focusLost(panel) || root.current?.contains(el) || el?.contains(root.current)) panel.focus();
        if (swipe && !springs.reduceMotion) return slide(by);
        const way = Math.sign(by);
        const reduce = springs.reduceMotion;
        const paint = (v: number) => {
            panel.style.transform = v && !reduce ? `translateX(${v * SHIFT}px)` : "";
            panel.style.opacity = v ? String(1 - Math.abs(v)) : "";
        };
        const rtl = getComputedStyle(panel).direction === "rtl";
        const velocity = offset.getVelocity();
        const from = Math.max(-1, Math.min(1, offset.get() + (rtl ? -way : way)));
        offset.jump(from);
        paint(from);
        const unsubscribe = offset.on("change", paint);
        // Speed toward the rest carries over; speed away from it would first push the new panel further out.
        const run = animate(offset, 0, { ...(reduce ? FADE : springs.settle), velocity: velocity * from < 0 ? velocity : 0 });
        return () => {
            unsubscribe();
            run.stop();
            paint(0);
        };
    }, [currentId, over, swipe, slide, springs, offset]);
    useEffect(() => () => offset.stop(), [offset]);

    const keys = (event: KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(event);
        if (!arrowKeys || over || event.defaultPrevented || composing(event) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        const from = event.target as HTMLElement;
        const panel = panels.current.get(currentId);
        // Only where arrows mean nothing yet: never from a field, a radio group or tabs in the panel.
        const ours = from === panel || (panel?.contains(from) && /^h[1-6]$/.test(from.localName)) || rail.current?.contains(from) || from.closest(".beyWizard__footer")?.parentElement === body.current;
        if (!ours) return;
        const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
        const to = at + ((event.key === "ArrowRight") !== rtl ? 1 : -1);
        if (to < 0 || to >= steps.length) return;
        event.preventDefault();
        if (!event.repeat) void go(to);
    };

    const message = over ? undefined : errors[currentId];
    const errorId = `${uid}error`;
    const positionId = `${uid}position`;

    const panes = steps.map((s, i) => i <= furthest && (
        <div
            key={s.id}
            ref={(el) => {
                if (el) panels.current.set(s.id, el);
                else panels.current.delete(s.id);
            }}
            role="group"
            aria-labelledby={`${stepTitleId(stepperId, i)} ${positionId}`}
            aria-describedby={i === at && typeof message === "string" ? errorId : undefined}
            tabIndex={-1}
            hidden={i !== at || over}
            // Beside the shown one while it slides, and out of reach.
            inert={(swipe && (i !== at || over)) || undefined}
            className="beyWizard__panel"
        >
            {s.content}
        </div>
    ));
    const ending = over && (
        <div ref={doneRef} role="group" aria-label={successLabel || undefined} tabIndex={-1} className="beyWizard__panel">
            {donePanel}
        </div>
    );

    return (
        // eslint-disable-next-line no-restricted-syntax -- only hears the arrows its own steps and buttons let through
        <div {...rest} ref={setRoot} onKeyDown={keys} className={cx("beyWizard", className)} data-orientation={orientation === "vertical" ? "vertical" : "horizontal"}>
            <Stepper
                ref={rail}
                id={stepperId}
                className="beyWizard__steps"
                steps={steps.map((s, i) => ({
                    id: s.id,
                    title: s.title,
                    detail: skippedIds.has(s.id) ? skippedLabel : s.answer != null && (allDone || passedIds.has(s.id)) ? s.answer : s.detail,
                    invalid: Boolean(errors[s.id]),
                    complete: (allDone && !skippedIds.has(s.id)) || (passedIds.has(s.id) && i !== at),
                    disabled: i > furthest,
                }))}
                current={over ? "" : currentId}
                onStepSelect={over ? undefined : (id) => void go(steps.findIndex((s) => s.id === id))}
                orientation={orientation}
                label={stepsLabel}
                completeLabel={completeLabel}
                invalidLabel={stepInvalidLabel}
                positionLabel={positionLabel}
            />
            <div ref={body} className="beyWizard__body" data-swipe={swipe || undefined}>
                <span id={positionId} hidden>{positionLabel(at + 1, steps.length)}</span>
                {swipe ? <div ref={stage} className="beyWizard__stage">{panes}{ending}</div> : panes}
                {!swipe && ending}
                {typeof message === "string" && (
                    <p id={errorId} className="beyWizard__error">
                        <AlertGlyph />
                        <span>{message}</span>
                    </p>
                )}
                {!over && <div className="beyWizard__footer">
                    {onCancel && <Button tone="ghost" onClick={onCancel}>{cancelLabel}</Button>}
                    <div className="beyWizard__nav">
                        {at > 0 && <Button tone="secondary" onClick={() => void go(at - 1)}>{backLabel}</Button>}
                        {steps[at].optional && <Button tone="ghost" onClick={skip}>{skipLabel}</Button>}
                        <Button
                            tone="primary"
                            status={shown}
                            onClick={() => void (last ? done() : go(at + 1))}
                        >
                            {last ? finishLabel : nextLabel}
                        </Button>
                    </div>
                </div>}
            </div>
        </div>
    );
}
