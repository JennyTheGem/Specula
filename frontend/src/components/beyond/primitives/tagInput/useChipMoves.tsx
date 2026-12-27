"use client";

import { Component, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

import { animate, ended, motionValue, type MotionValue } from "../../animate/motion";
import { project } from "../../animate/release";
import { useSprings } from "../../animate/springs";
import { roomToward } from "../../animate/useSwing";
import { activeElement, focusLost, isElement } from "../../dom";
import { usePickUp } from "../../gesture/usePickUp";
import { useStopWhenOff } from "../../state/disabled";
import { slotAt, type Point } from "./slots";

// The box lays the chips out, wrapping included, and `translate` carries each one from where it was to where it is now.
// While a chip is held its new place is only the CSS `order` of the chips, so the DOM, focus and the caret stay put.

const LIFT_SCALE = 1.05;
// Mouse travel in px before a press on the remove button drags the chip, so a slip of the hand still removes it.
const BUTTON_SLOP = 10;
// How far, in px, a chip may swing past its place: less than the gap to the next one.
const CHIP_SWING = 4;

/** Runs `run` just before React changes the page, the last moment the chips can be measured where they are. */
export class BeforeCommit extends Component<{ run: () => void }> {
    getSnapshotBeforeUpdate() {
        this.props.run();
        return null;
    }
    componentDidUpdate() {}
    render() {
        return null;
    }
}

type Mover = { el: HTMLElement; x: MotionValue<number>; y: MotionValue<number>; scale: MotionValue<number> };

function moverOf(el: HTMLElement): Mover {
    const m: Mover = { el, x: motionValue(0), y: motionValue(0), scale: motionValue(1) };
    // Written as it changes, so a new layout and the offset that hides it always land in the same frame.
    const write = () => {
        const x = m.x.get(), y = m.y.get(), s = m.scale.get();
        el.style.translate = x || y ? `${x}px ${y}px` : "";
        el.style.scale = s === 1 ? "" : String(s);
    };
    for (const v of [m.x, m.y, m.scale]) v.on("change", write);
    return m;
}

type Drag = {
    tag: string;
    from: number;
    to: number;
    /** The box's inner width the slots were measured at. */
    width: number;
    slots: Point[];
    row: number;
    rtl: boolean;
    /** The chip's middle on the screen when it was lifted. */
    start: Point;
};

type Options = {
    boxRef: RefObject<HTMLDivElement | null>;
    inputRef: RefObject<HTMLInputElement | null>;
    tags: string[];
    /** Whether chips can be dragged now. Turning it off puts a held one back. */
    on: boolean;
    onLift: () => void;
    onMove: (from: number, to: number) => void;
};

/** Moves the chips of a wrapping field: dragging one to another place, and gliding all of them to wherever a new list puts them. */
export function useChipMoves({ boxRef, inputRef, tags, on, onLift, onMove }: Options) {
    const springs = useSprings();
    const [chips] = useState(() => new Map<string, HTMLLIElement>());
    const [movers] = useState(() => new WeakMap<Element, Mover>());
    const drag = useRef<Drag | null>(null);
    // Set by a drop until the chips are on their way to their places.
    const release = useRef<{ tag: string; velocity: Point } | null>(null);
    const before = useRef<{ at: Map<Element, Point>; focused: HTMLElement | null } | null>(null);
    const shown = useRef(tags);
    const [, setDrops] = useState(0);

    const mover = (el: HTMLElement) => {
        let m = movers.get(el);
        if (!m) movers.set(el, (m = moverOf(el)));
        return m;
    };
    // The list item holds the place, the chip inside it moves.
    const chipOf = (tag: string) => chips.get(tag)?.firstElementChild as HTMLElement | null | undefined;

    /** The top left of the box's content on the screen, which every place below counts from. */
    const origin = () => {
        const b = boxRef.current!;
        const r = b.getBoundingClientRect();
        return { x: r.left + b.clientLeft - b.scrollLeft, y: r.top + b.clientTop - b.scrollTop };
    };
    const middle = (li: Element, o: Point) => {
        const r = li.getBoundingClientRect();
        return { x: r.left + r.width / 2 - o.x, y: r.top + r.height / 2 - o.y };
    };
    /** Where every chip and the text field are laid out, by the element that moves. */
    const layout = () => {
        const o = origin();
        const at = new Map<Element, Point>();
        for (const li of chips.values()) if (li.firstElementChild) at.set(li.firstElementChild, middle(li, o));
        const el = inputRef.current;
        if (el) {
            const r = el.getBoundingClientRect();
            const m = mover(el);
            // Its width fills the row, so it is known by the edge its text starts at.
            const x = getComputedStyle(el).direction === "rtl" ? r.right : r.left;
            at.set(el, { x: x - o.x - m.x.get(), y: r.top + r.height / 2 - o.y - m.y.get() });
        }
        return at;
    };

    /** Readies `m` to move to rest from `dx`, `dy` further away than it is, keeping its speed. Every chip is measured before the first one moves. */
    const settle = (m: Mover, dx: number, dy: number, reordered = true, velocity?: Point) => {
        const x = m.x.get() + dx, y = m.y.get() + dy;
        const v = velocity ?? { x: m.x.getVelocity(), y: m.y.getVelocity() };
        // A chip at the end of a row may swing into the field's padding, not over its edge.
        const spring = (axis: "x" | "y", way: number) =>
            reordered ? springs.drop(way, v[axis], () => Math.min(CHIP_SWING, roomToward(m.el, axis, way || v[axis], 0, ".beyTagInput__box"))) : springs.popover;
        const sx = spring("x", -x), sy = spring("y", -y);
        return () => {
            if (springs.reduceMotion) {
                m.x.jump(0);
                m.y.jump(0);
                if (m.el !== inputRef.current && (dx || dy || velocity)) void animate(m.el, { opacity: [0.4, 1] }, springs.settle);
                return Promise.resolve([true, true]);
            }
            m.x.jump(x);
            m.y.jump(y);
            return Promise.all([ended(animate(m.x, 0, { ...sx, velocity: v.x }), m.x), ended(animate(m.y, 0, { ...sy, velocity: v.y }), m.y)]);
        };
    };

    /** Gives the held chip the place `to`: the others and the text field glide from where they are. */
    const arrange = (d: Drag, to: number) => {
        const was = layout();
        d.to = to;
        const b = boxRef.current!;
        const held = chips.get(d.tag);
        if (held) held.style.order = String(2 * to + 1);
        // It grows with an order that takes another row, and shrinks back only after the drop, so it never moves back and forth under the pointer.
        b.style.minHeight = `${b.getBoundingClientRect().height}px`;
        const mine = chipOf(d.tag);
        const moves: (() => unknown)[] = [];
        layout().forEach((now, el) => {
            const old = was.get(el);
            if (el === mine || !old || (old.x === now.x && old.y === now.y)) return;
            moves.push(settle(mover(el as HTMLElement), old.x - now.x, old.y - now.y));
        });
        for (const move of moves) move();
    };

    /** The held chip's place in each order. The others take the even `order` numbers and it takes an odd one between them. */
    const measure = (d: Pick<Drag, "tag" | "to">) => {
        const b = boxRef.current!;
        const held = chips.get(d.tag)!;
        b.style.minHeight = `${b.getBoundingClientRect().height}px`;
        const others = tags.filter((t) => t !== d.tag);
        others.forEach((t, i) => { const li = chips.get(t); if (li) li.style.order = String(2 * i + 2); });
        if (inputRef.current) inputRef.current.style.order = String(2 * tags.length + 2);
        const slots = tags.map((_, i) => {
            held.style.order = String(2 * i + 1);
            return middle(held, origin());
        });
        held.style.order = String(2 * d.to + 1);
        return { slots, width: b.clientWidth, row: held.getBoundingClientRect().height, rtl: getComputedStyle(b).direction === "rtl" };
    };

    const clear = () => {
        for (const li of chips.values()) li.style.order = "";
        if (inputRef.current) inputRef.current.style.order = "";
        if (boxRef.current) {
            boxRef.current.style.minHeight = "";
            delete boxRef.current.dataset.dragging;
        }
    };

    /** The held chip's middle in the box, for the pointer that carries it. */
    const carried = (d: Drag, p: { x: number; y: number; x0: number; y0: number }) => {
        const o = origin();
        return { x: d.start.x + p.x - p.x0 - o.x, y: d.start.y + p.y - p.y0 - o.y };
    };
    const follow = (d: Drag, at: Point) => {
        const li = chips.get(d.tag);
        const chip = chipOf(d.tag);
        if (!li || !chip) return;
        const slot = middle(li, origin());
        const m = mover(chip);
        m.x.set(at.x - slot.x);
        m.y.set(at.y - slot.y);
    };

    const pickUp = usePickUp<string>({
        root: boxRef,
        onLift: ({ data: tag }) => {
            const from = tags.indexOf(tag);
            const li = chips.get(tag);
            const chip = chipOf(tag);
            if (!on || from < 0 || !li || !chip) return false;
            const m = mover(chip);
            m.x.stop();
            m.y.stop();
            const at = middle(li, { x: 0, y: 0 });
            const start = { x: at.x + m.x.get(), y: at.y + m.y.get() };
            boxRef.current!.dataset.dragging = "";
            li.dataset.lifted = "";
            drag.current = { tag, from, to: from, start, ...measure({ tag, to: from }) };
            if (!springs.reduceMotion) void animate(m.scale, LIFT_SCALE, springs.release);
            onLift();
            return true;
        },
        onMove: (p) => {
            const d = drag.current;
            if (!d) return;
            // The box got another width, so the rows break elsewhere.
            if (boxRef.current!.clientWidth !== d.width) Object.assign(d, measure(d));
            const at = carried(d, p);
            const to = slotAt(at, d.slots, d.to, d.row, d.rtl);
            if (to !== d.to) arrange(d, to);
            follow(d, carried(d, p));
        },
        onDrop: (p, velocity) => {
            const d = drag.current;
            if (!d) return;
            const at = carried(d, p);
            // A flick goes on to where it would coast to a stop.
            letGo(d, slotAt({ x: at.x + project(velocity.x), y: at.y + project(velocity.y) }, d.slots, d.to, d.row, d.rtl), velocity);
        },
        onCancel: () => { if (drag.current) letGo(drag.current, drag.current.from, { x: 0, y: 0 }); },
    });

    // The new list and the chips' places are settled in one commit. A list the app did not change glides back in it.
    const letGo = (d: Drag, to: number, velocity: Point) => {
        drag.current = null;
        release.current = { tag: d.tag, velocity };
        setDrops((n) => n + 1);
        if (to !== d.from) onMove(d.from, to);
    };
    useStopWhenOff(!on, () => pickUp.cancel());

    const changed = () => shown.current.length !== tags.length || shown.current.some((t, i) => t !== tags[i]);

    const beforeCommit = () => {
        if (!boxRef.current || !(release.current || changed())) return;
        before.current = { at: layout(), focused: activeElement(boxRef.current) };
    };

    useLayoutEffect(() => {
        const was = before.current;
        before.current = null;
        const old = shown.current;
        shown.current = tags;
        if (!was || !boxRef.current) return;
        // The list changed under a drag: its places are not these any more, so the chip goes home.
        const held = drag.current;
        if (held) {
            drag.current = null;
            pickUp.cancel();
        }
        const drop = release.current ?? (held && { tag: held.tag, velocity: { x: 0, y: 0 } });
        release.current = null;
        if (drop) clear();
        const reordered = !!drop || (old.length === tags.length && tags.every((t) => old.includes(t)));

        const moves: (() => unknown)[] = [];
        layout().forEach((now, el) => {
            const from = was.at.get(el);
            // After an add or a remove the text field is in its place at once, typing goes on there.
            if (!from || (el === inputRef.current && !reordered)) return;
            const dx = from.x - now.x, dy = from.y - now.y;
            const mine = drop && el === chipOf(drop.tag);
            if (!mine && !dx && !dy) return;
            const m = mover(el as HTMLElement);
            const go = settle(m, dx, dy, reordered, mine ? drop.velocity : undefined);
            moves.push(() => {
                const done = go();
                if (!mine) return;
                const li = chips.get(drop.tag)!;
                delete li.dataset.lifted;
                li.dataset.settling = "";
                void animate(m.scale, 1, springs.release);
                void done.then(() => { delete li.dataset.settling; });
            });
        });
        for (const move of moves) move();
        // Moving a node in the page can drop its focus, so the chip takes it back.
        const { focused } = was;
        if (focused && boxRef.current.contains(focused) && focusLost(boxRef.current)) focused.focus({ preventScroll: true });
    });

    return {
        beforeCommit,
        chipRef: (tag: string) => (li: HTMLLIElement | null) => {
            if (li) chips.set(tag, li);
            else chips.delete(tag);
        },
        boxProps: {
            onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
                const hit = on && isElement(e.target) ? e.target.closest(".beyChip__item") : null;
                if (!hit) return;
                // On touch the target of a remove button reaches over the chips above and below it: the one under the finger is meant.
                const under = tags.find((t) => {
                    const r = chips.get(t)?.getBoundingClientRect();
                    return r && e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
                });
                const tag = under ?? tags.find((t) => chips.get(t) === hit);
                const li = tag !== undefined && chips.get(tag);
                if (li) pickUp.press(e, li, tag, false, (e.target as Element).closest("button") ? BUTTON_SLOP : undefined);
            },
            onClickCapture: pickUp.onClickCapture,
            onContextMenu: pickUp.onContextMenu,
        },
    };
}
