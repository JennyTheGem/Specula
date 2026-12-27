"use client";

import { useContext, useEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode, type Ref, type RefObject } from "react";

import { activeElement, byId, eventTarget, holds, ownerDocument, ownerRoot, ownerWindow } from "../../dom";
import { AlertGlyph } from "../../icon/statusGlyphs";
import { announce } from "../../state/announce";
import { FieldContext, FieldMarksContext, useFieldText, type FieldMarks } from "./fieldContext";
import { cx, firstInvalid, useFormReset, useMergedRef, useStableHandler, watchSubmits } from "../../utils";
import "./field.css";

export type FieldProps = {
    /** The visible label. Becomes the control's accessible name. */
    label: ReactNode;
    /** Help text under the control, or under the label when inline. Read after the name. */
    hint?: ReactNode;
    /** Error text with a glyph. Giving one marks the control invalid. Without one, the browser's own message shows once a submit
     *  rejects the control. */
    error?: ReactNode;
    /** Marks the control required and shows a star after the label. */
    required?: boolean;
    /** `optional` drops the star and shows "Optional" after the label of a field without `required`, also when only its control has it. Default `required`, or what the Form around it says. */
    marks?: FieldMarks;
    /** The text of that "Optional". */
    optionalLabel?: string;
    /** `inline` is a settings row: label and hint leading, the control trailing, or under them once they no longer fit side by side. Pick one and keep it: a change remounts the control. */
    layout?: "stack" | "inline";
    /** The control's id. Generated when left out. */
    id?: string;
    children: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "ref" | "id">;

// A label only forwards its click to a labelable element. For a custom control
// (a div with role=slider, a group, an editable text box), focus it, or where Tab would land inside.
const LABELABLE = "input,select,textarea,button,meter,output,progress";
const TABBABLE = ["input", "select", "textarea", "button", "a[href]", "[tabindex]", '[contenteditable]:not([contenteditable="false"])']
    .map((s) => `${s}:not([tabindex="-1"]):not(:disabled)`)
    .join(",");
function focusUnlabelable(e: MouseEvent<HTMLLabelElement>) {
    const label = e.currentTarget;
    const target = byId(label.htmlFor, label);
    const hit = (e.target as Element).closest("a,button,input,select,textarea");
    if (!target || target.matches(LABELABLE) || (hit && label.contains(hit))) return;
    const inner = target.matches(TABBABLE)
        ? target
        : (target.querySelector<HTMLElement>('input[type="radio"]:checked:not(:disabled)') ?? target.querySelector<HTMLElement>(TABBABLE));
    inner?.focus();
}

// What can change a value, wherever it happens: a button beside the field can set it too.
const CHANGES = ["input", "change", "click", "keyup", "pointerup", "focusout", "drop"];

// The browser's message for the control inside, from the submit that rejects it until it is valid again or the form resets.
function useNativeError(box: RefObject<HTMLDivElement | null>) {
    const [message, setMessage] = useState("");
    const rejected = useRef<HTMLInputElement[]>([]);
    const control = useRef<HTMLInputElement | null>(null);
    const recheck = useStableHandler(() => {
        rejected.current = rejected.current.filter((el) => el.isConnected && el.willValidate && !el.validity.valid);
        control.current = rejected.current[0] ?? null;
        setMessage(control.current?.validationMessage ?? "");
    });

    useEffect(() => {
        const el = box.current;
        if (!el) return;
        const submitting = watchSubmits(el);
        const onInvalid = (event: Event) => {
            const control = event.target as HTMLInputElement;
            // A hidden input, or one that says so, stands in for a control with a message of its own.
            if (control.hidden || control.hasAttribute("data-own-message") || control.closest(".beyField") !== el) return;
            if (!submitting(control.form)) return;
            // Already taken, by an ErrorSummary: focus and speech are its job.
            const ours = !event.defaultPrevented && firstInvalid(control);
            // No browser bubble saying the same.
            event.preventDefault();
            if (!rejected.current.includes(control)) rejected.current.push(control);
            // A tick later, once the app's own onInvalid has set its text.
            setTimeout(() => {
                recheck();
                if (!ours) return;
                // A focus move reads the message with the control, once it has rendered.
                if (activeElement(control) === control) announce(control.validationMessage, "polite", control);
                else setTimeout(() => control.focus());
            });
        };
        el.addEventListener("invalid", onInvalid, true);
        return () => el.removeEventListener("invalid", onInvalid, true);
    }, [box, recheck]);

    const shown = message !== "";
    useEffect(() => {
        if (!shown) return;
        const root = ownerRoot(box.current);
        // A tick later, once the control has updated its own validity.
        const soon = () => setTimeout(recheck);
        for (const name of CHANGES) root.addEventListener(name, soon);
        return () => {
            for (const name of CHANGES) root.removeEventListener(name, soon);
        };
    }, [box, shown, recheck]);
    // A value set from outside renders, it fires no event.
    useEffect(() => {
        if (rejected.current.length) recheck();
    });
    useFormReset(control, () => {
        rejected.current = [];
        recheck();
    });
    return message;
}

// Wires a label, hint and error text to the control inside it through context,
// so the ids never have to be threaded by hand.
export default function Field({ label, hint, error, required = false, marks, optionalLabel, layout = "stack", id, children, className, ref, ...rest }: FieldProps) {
    const own = useRef<HTMLDivElement>(null);
    const setOwn = useMergedRef(own, ref);
    const native = useNativeError(own);
    const problem = error || native || undefined;
    const { auto, hintId, errorId, describedBy } = useFieldText(hint, problem);
    const controlId = id ?? `${auto}control`;
    const labelId = `${auto}label`;

    const name = (
        <label id={labelId} htmlFor={controlId} className="beyField__label" onClick={focusUnlabelable}>
            {label}
            <FieldMark required={required} marks={marks} optionalLabel={optionalLabel} />
        </label>
    );
    const control = (
        <FieldContext.Provider value={{ id: controlId, labelId, describedBy, invalid: Boolean(problem), required }}>
            {children}
        </FieldContext.Provider>
    );
    const help = hint && <p id={hintId} className="beyField__hint">{hint}</p>;

    return (
        <div {...rest} ref={setOwn} className={cx("beyField", className)}>
            {layout === "inline" ? (
                // The hint shows before the control here, so it comes first for reading and Tab too.
                <div className="beyField__row">
                    <div className="beyField__text">{name}{help}</div>
                    {control}
                </div>
            ) : (
                <>{name}{control}{help}</>
            )}
            <FieldError id={errorId} error={problem} quiet={!error} />
        </div>
    );
}

/** What follows a label: the star, or "Optional". A group with a legend passes `requiredLabel` to say "required" as text. */
export function FieldMark({ required, marks, optionalLabel, requiredLabel }: {
    required: boolean;
    marks?: FieldMarks;
    optionalLabel?: string;
    requiredLabel?: string;
}) {
    const around = useContext(FieldMarksContext);
    const optional = (marks ?? around.marks) === "optional";
    if (!required) {
        return optional ? <>{" "}<span className="beyField__optional">{optionalLabel ?? around.optionalLabel ?? "Optional"}</span></> : null;
    }
    return (
        <>
            {requiredLabel && <>{" "}<span className="sr-only">{requiredLabel}</span></>}
            {!optional && <span className="beyField__required" aria-hidden="true">*</span>}
        </>
    );
}

// The element focus last left, so an error set on blur knows it belongs to the field just left.
let lastLeft: Element | null = null;
const tracked = new WeakSet<Node>();
// The shadow root too: focus that moves within one is not heard outside it.
const track = (near: Node | null) => {
    for (const root of [ownerDocument(near), ownerRoot(near)]) {
        if (tracked.has(root)) continue;
        tracked.add(root);
        root.addEventListener("focusout", (e) => {
            lastLeft = eventTarget(e);
        }, true);
    }
};

/** The error row under a control, for groups that draw their own label. */
export function FieldError({ id, error, quiet = false }: {
    id?: string;
    error?: ReactNode;
    /** Skips the announcement, for a control that already speaks its own message. */
    quiet?: boolean;
}) {
    const [shownError, setShownError] = useState(error);
    if (error && error !== shownError) setShownError(error);
    const slot = useRef<HTMLDivElement>(null);
    const said = useRef("");

    useEffect(() => track(slot.current), []);

    // Spoken once per new text, when it shows in the field being worked in or the one just left.
    // Errors a submit puts on other fields are left to the error summary.
    useEffect(() => {
        if (!error) {
            said.current = "";
            return;
        }
        const view = ownerWindow(slot.current);
        // reduce-motion: waits a frame to read the field, nothing moves
        const frame = view.requestAnimationFrame(() => {
            const field = slot.current?.parentElement;
            const text = slot.current?.querySelector(".beyField__error")?.textContent?.trim();
            if (!field || !text || text === said.current) return;
            said.current = text;
            const here = field.contains(activeElement(field)) || holds(field, lastLeft);
            if (here && !quiet) announce(text, "polite", field);
        });
        return () => view.cancelAnimationFrame(frame);
    });
    // Always mounted, so the error opens and closes its space instead of
    // jumping what sits below. The last text stays while it closes.
    return (
        <div ref={slot} className="beyField__errorSlot" data-open={error ? "" : undefined} aria-hidden={error ? undefined : true}>
            <div className="beyField__errorClip">
                {shownError && (
                    <p id={id} className="beyField__error">
                        <AlertGlyph />
                        <span>{shownError}</span>
                    </p>
                )}
            </div>
        </div>
    );
}
