"use client";

import { createContext, useCallback, useContext, useId, useLayoutEffect, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";

import { motion } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { useCollapse } from "../../animate/useCollapse";
import { ChevronGlyph } from "../../icon/statusGlyphs";
import { usePersistentState } from "../../state/usePersistentState";
import { cx, useMergedRef } from "../../utils";
import "./accordion.css";

type AccordionContextValue = {
    open: string[];
    toggle: (value: string) => void;
    /** False when one item must stay open, so its trigger reads as disabled. */
    canClose: boolean;
    separated: boolean;
    level: HeadingLevel;
    id: (part: "trigger" | "panel", value: string) => string;
    root: RefObject<HTMLDivElement | null>;
    /** Set while open items are remembered: tells which items there are. */
    register?: (value: string) => () => void;
};

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

const AccordionContext = createContext<AccordionContextValue | null>(null);

const list = (v: string | string[] | null | undefined) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const isValues = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");

type AccordionBase = {
    /** A divided list, or each item on its own card. */
    look?: "plain" | "separated";
    /** The heading level around each trigger, to fit the page outline. */
    level?: HeadingLevel;
    /** Single only: whether the open item closes when its trigger is pressed again. */
    collapsible?: boolean;
    /** Remembers the open items in localStorage under this key. A bad stored value is ignored, and a controlled accordion does not use it. */
    storageKey?: string;
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "defaultValue" | "onChange">;

export type AccordionProps = AccordionBase &
    (
        | {
              /** Whether one item or several can be open at once. */
              type?: "single";
              /** The open item, controlled, null for none. An array with `multiple`. */
              value?: string | null;
              /** The items open on the first render, uncontrolled. */
              defaultValue?: string | null;
              /** Called with what is open after a press. */
              onValueChange?: (value: string | null) => void;
          }
        | { type: "multiple"; value?: string[]; defaultValue?: string[]; onValueChange?: (value: string[]) => void }
    );

/** Owns which items are open. Controlled with `value`, or uncontrolled from `defaultValue`. */
function Accordion(props: AccordionProps) {
    const { type: _type, value: _value, defaultValue, onValueChange: _onValueChange, look = "plain", level = 3, collapsible = true, storageKey, className, children, ref, ...rest } = props;
    const multiple = props.type === "multiple";
    const base = useId();
    const root = useRef<HTMLDivElement>(null);
    const setRoot = useMergedRef(root, ref);
    const [own, setOwn] = useState(() => list(defaultValue));
    const [stored, setStored] = usePersistentState<string[] | null>(storageKey ?? "", null, { validate: isValues });
    // Which items there are, so a stored one that is gone opens nothing and closes nothing.
    const [items, setItems] = useState<ReadonlySet<string>>(new Set());
    const register = useCallback((v: string) => {
        setItems((all) => new Set(all).add(v));
        return () => setItems((all) => new Set([...all].filter((one) => one !== v)));
    }, []);
    const kept = storageKey && stored ? stored.filter((v) => !items.size || items.has(v)) : null;
    // Closed on purpose is kept too, unless one item has to be open.
    const keeps = kept && (kept.length > 0 || (stored?.length === 0 && (multiple || collapsible)));
    const open = props.value !== undefined ? list(props.value) : keeps ? (multiple ? kept : kept.slice(0, 1)) : storageKey ? list(defaultValue) : own;

    const toggle = (v: string) => {
        const isOpen = open.includes(v);
        if (isOpen && !multiple && !collapsible) return;
        const next = isOpen ? open.filter((o) => o !== v) : multiple ? [...open, v] : [v];
        if (props.value === undefined) {
            if (storageKey) setStored(next);
            else setOwn(next);
        }
        if (props.type === "multiple") props.onValueChange?.(next);
        else props.onValueChange?.(next[0] ?? null);
    };

    const context: AccordionContextValue = {
        open,
        toggle,
        canClose: multiple || collapsible,
        separated: look === "separated",
        level,
        // An id cannot hold whitespace, aria-controls would read it as two ids.
        id: (part, v) => `${base}${part}-${v.replace(/\s+/g, "-")}`,
        root,
        register: storageKey ? register : undefined,
    };

    return (
        <AccordionContext.Provider value={context}>
            <div {...rest} ref={setRoot} className={cx("beyAccordion", `beyAccordion--${look}`, className)}>
                {children}
            </div>
        </AccordionContext.Provider>
    );
}

export type AccordionItemProps = {
    /** Ties the item to the accordion's open values. */
    value: string;
    /** The trigger's text. Wraps when long. */
    title: ReactNode;
    /** Cannot open. Out of the tab order, and skipped by the arrow keys. */
    disabled?: boolean;
    /** false drops the heading around the trigger and the panel's region role, so a list of groups in a nav adds nothing to the page outline. */
    outline?: boolean;
    /** The panel's content. Stays mounted while closed, so it keeps its state. */
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "title">;

// The trigger and the panel are fixed by the pattern (a heading around a button,
// a region named by it, both left out with `outline={false}`), so the item draws them.
function AccordionItem({ value, title, disabled = false, outline = true, className, children, ref, ...rest }: AccordionItemProps) {
    const acc = useContext(AccordionContext);
    if (!acc) throw new Error("[Accordion] Accordion.Item must sit inside <Accordion>.");
    const springs = useSprings();
    const open = acc.open.includes(value);
    const panel = useRef<HTMLDivElement>(null);
    const content = useRef<HTMLDivElement>(null);
    const Heading = outline ? (`h${acc.level}` as const) : "div";
    const triggerId = acc.id("trigger", value);
    const panelId = acc.id("panel", value);
    const locked = open && !acc.canClose;
    const { register } = acc;
    useLayoutEffect(() => register?.(value), [register, value]);

    // Find in page reveals a closed panel, so its item opens with the match.
    const startHidden = useCollapse(panel, open, { contentRef: content, disabled, onFound: () => acc.toggle(value) });

    const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
        const root = acc.root.current;
        if (!root) return;
        const triggers = [...root.querySelectorAll<HTMLButtonElement>(".beyAccordion__trigger")].filter((t) => !t.disabled && t.closest(".beyAccordion") === root);
        const i = triggers.indexOf(e.currentTarget);
        const to = ({ ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: triggers.length - 1 } as Record<string, number>)[e.key];
        if (to === undefined || !triggers.length) return;
        e.preventDefault();
        triggers[(to + triggers.length) % triggers.length].focus();
    };

    return (
        <div {...rest} ref={ref} data-state={open ? "open" : "closed"} className={cx("beyAccordion__item", acc.separated && "ui-content-container", className)}>
            <Heading className="beyAccordion__heading">
                <button
                    type="button"
                    id={triggerId}
                    className={cx("beyAccordion__trigger", "ui-text", disabled && "deactive")}
                    aria-expanded={open}
                    aria-controls={panelId}
                    aria-disabled={locked || undefined}
                    disabled={disabled}
                    onClick={() => acc.toggle(value)}
                    onKeyDown={onKeyDown}
                >
                    <span className="beyAccordion__title">{title}</span>
                    <span className="beyAccordion__icon">
                        <motion.span className="beyAccordion__chevron" initial={false} animate={{ rotate: open ? 180 : 0 }} transition={springs.settle}>
                            <ChevronGlyph />
                        </motion.span>
                    </span>
                </button>
            </Heading>
            <div ref={panel} id={panelId} role={outline ? "region" : undefined} aria-labelledby={outline ? triggerId : undefined} hidden={startHidden} className="beyAccordion__panel">
                <div ref={content} className="beyAccordion__content">
                    {children}
                </div>
            </div>
        </div>
    );
}

export default Object.assign(Accordion, { Item: AccordionItem });
export { AccordionItem };
