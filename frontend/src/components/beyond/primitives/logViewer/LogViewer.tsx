"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from "react";

import { AnimatePresence, animate, ended, motion, motionValue } from "../../animate/motion";
import { POPOVER_SCALE, useSprings } from "../../animate/springs";
import { ownerWindow, scaleOf } from "../../dom";
import { AlertGlyph, ChevronGlyph, InfoGlyph, MinusGlyph, SearchGlyph, WarningGlyph } from "../../icon/statusGlyphs";
import { windowRange } from "../../scroll/useVirtualWindow";
import { announce } from "../../state/announce";
import { useControllableState } from "../../state/useControllableState";
import { cx, composing } from "../../utils";
import Button from "../button/Button";
import EmptyState from "../emptyState/EmptyState";
import FilterChips from "../filterChips/FilterChips";
import Input from "../input/Input";
import { parseAnsi, type AnsiRun } from "./ansi";
import { LOG_LEVELS, type LogLevel } from "./levels";
import "./logViewer.css";

/** One log entry. The message may carry ANSI colours; they are kept. */
export type LogLine = { level: LogLevel; message: string; time?: string; source?: string };

export type LogViewerProps = {
    /** Oldest first, each { level, message, time?, source? }. Append to stream: lines already drawn keep their place. ANSI colours
     *  in a message are kept. */
    lines: readonly LogLine[];
    /** The levels shown, controlled. Leave it out and pass `defaultLevels` to let the viewer hold them. */
    levels?: readonly LogLevel[];
    /** Every level unless given. */
    defaultLevels?: readonly LogLevel[];
    /** A filter pressed, with the levels now shown, lowest first. */
    onLevelsChange?: (levels: LogLevel[]) => void;
    /** The search text, controlled. Leave it out and pass `defaultSearch` to let the viewer hold it. */
    search?: string;
    /** The search text at first, when the viewer holds it. */
    defaultSearch?: string;
    /** Every edit of the search, as typed. */
    onSearchChange?: (search: string) => void;
    /** Keep the newest line in view. Scrolling up pauses it, scrolling to the end or the jump button resumes it. */
    follow?: boolean;
    /** The level filters and the search above the log. False leaves a plain tail for a small panel; `levels` and `search` still apply. */
    toolbar?: boolean;
    /** Rows kept mounted past each edge of the view. */
    overscan?: number;
    /** Shown in place of the rows when there are none. Default: an EmptyState saying `emptyLabel`. */
    empty?: ReactNode;
    /** Filters, search and stepping are off. The log still scrolls and reads. */
    disabled?: boolean;
    /** The accessible name of the log. */
    label?: string;
    /** Each level's name, on its filter and read for each line. */
    levelLabels?: Partial<Record<LogLevel, string>>;
    /** Names the row of level filters. */
    filterLabel?: string;
    /** Names the search field. */
    searchLabel?: string;
    /** The current match and how many there are, after the search text. */
    matchLabel?: (at: number, total: number) => string;
    /** How many matches, before the first step through them. */
    countLabel?: (total: number) => string;
    /** Shown after the search text when nothing matches. */
    noMatchLabel?: string;
    /** Names the button that steps to the previous match. */
    previousLabel?: string;
    /** Names the button that steps to the next match. */
    nextLabel?: string;
    /** The jump button, shown while scrolled up. */
    newestLabel?: string;
    /** Lines that arrived while scrolled up, read with the jump button. */
    newLabel?: (count: number) => string;
    /** Shown when there are no lines at all. */
    emptyLabel?: string;
    /** Shown when there are lines, but the level filter hides them all. */
    hiddenLabel?: (count: number) => string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "children" | "onChange">;

const LABELS: Record<LogLevel, string> = { debug: "Debug", info: "Info", warn: "Warning", error: "Error" };
const GLYPHS: Record<LogLevel, () => ReactNode> = { debug: MinusGlyph, info: InfoGlyph, warn: WarningGlyph, error: AlertGlyph };
// How close to the end, in CSS px, still counts as reading the newest line.
const EDGE = 8;
const SHOWN = { opacity: 1, scale: 1 };
const HIDDEN = { opacity: 0, scale: POPOVER_SCALE };
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

type Parsed = { runs: AnsiRun[]; plain: string; lower: string };
// Lines are parsed once each, however often the log re-renders.
const parsedLines = new WeakMap<LogLine, Parsed>();
function parsed(line: LogLine): Parsed {
    let p = parsedLines.get(line);
    if (!p) {
        const runs = parseAnsi(String(line.message).replace(/\r?\n/g, " "));
        const plain = runs.map((r) => r.text).join("");
        p = { runs, plain, lower: plain.toLowerCase() };
        parsedLines.set(line, p);
    }
    return p;
}

const levelOf = (l: LogLine): LogLevel => (Object.hasOwn(LABELS, l.level) ? l.level : "info");
const endOf = (el: HTMLElement) => Math.max(0, el.scrollHeight - el.clientHeight);
// Columns a string takes in the monospace face, a tab counted as its stop.
const columns = (s: string | undefined) => (s ? s.length + (s.match(/\t/g)?.length ?? 0) * 3 : 0);

type Match = { row: number; start: number; end: number };

/** Every match of `query` in the shown rows, in order. */
function findMatches(lines: readonly LogLine[], rows: readonly number[], query: string): Match[] {
    const q = query.toLowerCase();
    if (!q) return [];
    const out: Match[] = [];
    rows.forEach((line, row) => {
        const { lower } = parsed(lines[line]);
        for (let at = lower.indexOf(q); at >= 0; at = lower.indexOf(q, at + q.length)) out.push({ row, start: at, end: at + q.length });
    });
    return out;
}

/** The runs of one message, cut where a match starts or ends, matches wrapped in `<mark>`. */
function paint(runs: readonly AnsiRun[], marks: readonly Match[], current: Match | undefined): ReactNode[] {
    const out: ReactNode[] = [];
    let offset = 0;
    runs.forEach((run, r) => {
        const end = offset + run.text.length;
        const cuts = new Set([offset, end]);
        for (const m of marks) {
            if (m.start > offset && m.start < end) cuts.add(m.start);
            if (m.end > offset && m.end < end) cuts.add(m.end);
        }
        const points = [...cuts].sort((a, b) => a - b);
        for (let i = 0; i < points.length - 1; i++) {
            const [from, to] = [points[i], points[i + 1]];
            const text = run.text.slice(from - offset, to - offset);
            const style = cx(
                run.color && `beyLogViewer__ansi--${run.color}`,
                run.bold && "beyLogViewer__ansi--bold",
                run.dim && "beyLogViewer__ansi--dim",
                run.italic && "beyLogViewer__ansi--italic",
                run.underline && "beyLogViewer__ansi--underline",
            );
            const piece = style ? <span key={`${r}-${from}`} className={style}>{text}</span> : text;
            const mark = marks.find((m) => m.start <= from && m.end >= to);
            out.push(mark ? <mark key={`${r}-${from}`} className="beyLogViewer__mark" data-current={mark === current || undefined}>{piece}</mark> : piece);
        }
        offset = end;
    });
    return out;
}

/**
 * A log for build and deploy output: levelled lines with an aligned time and source, ANSI colours kept,
 * only the rows near the view mounted. Each level's filter shows its count, the search marks every match
 * and steps through them, and the log follows new lines until you scroll up, then offers a jump to the newest.
 */
export default function LogViewer({
    lines,
    levels: levelsProp,
    defaultLevels = LOG_LEVELS,
    onLevelsChange,
    search: searchProp,
    defaultSearch = "",
    onSearchChange,
    follow = true,
    toolbar = true,
    overscan = 10,
    empty,
    disabled = false,
    label = "Log",
    levelLabels,
    filterLabel = "Levels",
    searchLabel = "Search the log",
    matchLabel = (at, total) => `${at} of ${total}`,
    countLabel = (n) => `${n} ${n === 1 ? "match" : "matches"}`,
    noMatchLabel = "No matches",
    previousLabel = "Previous match",
    nextLabel = "Next match",
    newestLabel = "Jump to newest",
    newLabel = (n) => `${n} new`,
    emptyLabel = "No log lines yet",
    hiddenLabel = (n) => `${n} ${n === 1 ? "line is" : "lines are"} hidden by the level filter`,
    className,
    style,
    ref,
    ...rest
}: LogViewerProps) {
    const springs = useSprings();
    const names = { ...LABELS, ...levelLabels };
    const view = useRef<HTMLDivElement>(null);
    const content = useRef<HTMLDivElement>(null);

    const [levels, setLevels] = useControllableState<readonly LogLevel[]>({ value: levelsProp, defaultValue: defaultLevels, onChange: (l) => onLevelsChange?.([...l]) });
    const [query, setQuery] = useControllableState({ value: searchProp, defaultValue: defaultSearch, onChange: onSearchChange });

    const levelKey = String(LOG_LEVELS.filter((l) => levels.includes(l)));
    // The index in `lines` of each shown row.
    const rows = useMemo(() => {
        const out: number[] = [];
        lines.forEach((l, i) => levelKey.includes(levelOf(l)) && out.push(i));
        return out;
    }, [lines, levelKey]);
    const counts = useMemo(() => {
        const c: Record<LogLevel, number> = { debug: 0, info: 0, warn: 0, error: 0 };
        for (const l of lines) c[levelOf(l)]++;
        return c;
    }, [lines]);
    const widths = useMemo(() => {
        let time = 0, source = 0, message = 0;
        for (const i of rows) {
            const l = lines[i];
            time = Math.max(time, columns(l.time));
            source = Math.max(source, columns(l.source));
            message = Math.max(message, columns(parsed(l).plain));
        }
        return { time, source: Math.min(source, 24), message };
    }, [lines, rows]);
    const matches = useMemo(() => findMatches(lines, rows, query), [lines, rows, query]);

    // The current match, by line and offset, so lines arriving or a filter change never move it to another.
    const [current, setCurrent] = useState<{ line: number; start: number } | null>(null);
    const at = current ? matches.findIndex((m) => rows[m.row] === current.line && m.start === current.start) : -1;

    // Row height, measured from a drawn row: text size and density change it.
    const [size, setSize] = useState(20);
    const [box, setBox] = useState({ top: 0, height: 0 });
    const [start, end] = windowRange(rows.length, size, box.top, box.height || 400, overscan);

    // Following the newest line; a scroll up lets go.
    const stuck = useRef(true);
    const lastTop = useRef(0);
    // The line at the top of the view, kept across a filter change.
    const topLine = useRef<number | undefined>(undefined);
    const [away, setAway] = useState(false);
    // How many lines there were when the reader last had the newest one: the jump button counts the shown ones after.
    const [seenUpTo, setSeenUpTo] = useState(lines.length);
    const [scroll] = useState(() => motionValue(0));
    const heading = useRef(0);

    useEffect(() => {
        const off = scroll.on("change", (v) => view.current && (view.current.scrollTop = v));
        return () => off();
    }, [scroll]);

    const glideTo = (to: number) => {
        const vp = view.current;
        if (!vp) return;
        const moving = scroll.isAnimating();
        if (springs.reduceMotion || (!moving && Math.abs(to - vp.scrollTop) < 1)) {
            scroll.stop();
            vp.scrollTop = to;
            return;
        }
        if (moving && Math.abs(to - heading.current) < 1) return;
        if (!moving) scroll.jump(vp.scrollTop);
        heading.current = to;
        void ended(animate(scroll, to, springs.arrive), scroll);
    };
    // A wheel, a touch, a scroll key or the scrollbar stops a glide where it is.
    const letGo = () => {
        const vp = view.current;
        if (!vp || !scroll.isAnimating()) return;
        const top = vp.scrollTop;
        scroll.stop();
        vp.scrollTop = top;
    };

    const measure = () => {
        const vp = view.current;
        if (!vp) return;
        // Only when the rows in view change, so a scroll renders once per row crossed, not per event.
        const top = vp.scrollTop, height = vp.clientHeight;
        const rowsOf = (t: number) => [Math.floor(t / size), Math.ceil((t + (height || 400)) / size)];
        setBox((b) => {
            const [a, z] = rowsOf(b.top), [c, d] = rowsOf(top);
            return b.height === height && a === c && z === d ? b : { top, height };
        });
    };

    // Lets go of the newest line: the jump button counts the lines after this.
    const unstick = () => {
        if (stuck.current) setSeenUpTo(lines.length);
        stuck.current = false;
    };
    // The row at the top of the view, rounded so a scrollTop snapped to device pixels lands on the row set.
    const topRow = (vp: HTMLElement) => Math.round(vp.scrollTop / size);

    const onScroll = () => {
        const vp = view.current;
        if (!vp) return;
        const max = endOf(vp);
        if (scroll.isAnimating() && Math.abs(vp.scrollTop - Math.min(scroll.get(), max)) > 1) letGo();
        const atEnd = max - vp.scrollTop <= EDGE;
        if (vp.scrollTop < lastTop.current && !atEnd) unstick();
        else if (atEnd) {
            stuck.current = true;
            setSeenUpTo(lines.length);
        }
        lastTop.current = vp.scrollTop;
        topLine.current = rows[Math.min(rows.length - 1, topRow(vp))];
        // Without follow, away is off the end, except while a jump glides there.
        setAway(!stuck.current || (!follow && !atEnd && !scroll.isAnimating()));
        measure();
    };

    // Every render: text size and density change a row's height without resizing the box.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useLayoutEffect(() => {
        // Fractional, so thousands of rows down still line up; the computed height ignores a scaled parent.
        const row = content.current?.querySelector<HTMLElement>(".beyLogViewer__row");
        const height = row ? parseFloat(getComputedStyle(row).height) : NaN;
        if (height > 0 && height !== size) setSize(height);
        measure();
    });

    useEffect(() => {
        const vp = view.current;
        const win = ownerWindow(vp);
        if (!vp || !win.ResizeObserver) return;
        const observer = new win.ResizeObserver(() => setBox((b) => (b.top === vp.scrollTop && b.height === vp.clientHeight ? b : { top: vp.scrollTop, height: vp.clientHeight })));
        observer.observe(vp);
        return () => observer.disconnect();
    }, []);

    // New lines: the end stays in view while following.
    useLayoutEffect(() => {
        const vp = view.current;
        if (!vp) return;
        if (follow && stuck.current) {
            // A jump still gliding down heads for the new end instead.
            if (scroll.isAnimating()) glideTo(endOf(vp));
            else {
                vp.scrollTop = endOf(vp);
                lastTop.current = vp.scrollTop;
            }
        } else if (!follow) setAway(endOf(vp) - vp.scrollTop > EDGE);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lines, follow, size]);

    // A filter change keeps the line being read at the top, or the next one still shown.
    const shownLevels = useRef(levelKey);
    useLayoutEffect(() => {
        const vp = view.current;
        if (shownLevels.current === levelKey || !vp) return;
        shownLevels.current = levelKey;
        letGo();
        if (follow && stuck.current) vp.scrollTop = endOf(vp);
        else if (topLine.current !== undefined) {
            const row = rows.findIndex((line) => line >= topLine.current!);
            vp.scrollTop = row < 0 ? endOf(vp) : row * size;
        }
        lastTop.current = vp.scrollTop;
        measure();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [levelKey]);

    // A match stepped to: its row glides into the middle of the view, and the mark sideways into view.
    const [reveal, setReveal] = useState(0);
    useLayoutEffect(() => {
        const vp = view.current;
        const m = matches[at];
        if (!reveal || !vp || !m) return;
        const top = m.row * size;
        if (top < vp.scrollTop || top + size > vp.scrollTop + vp.clientHeight) {
            unstick();
            glideTo(Math.min(endOf(vp), Math.max(0, top - (vp.clientHeight - size) / 2)));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reveal]);
    // Once per step, as soon as the row is drawn: after that a sideways scroll is the reader's own.
    const revealed = useRef(0);
    useLayoutEffect(() => {
        const vp = view.current;
        const mark = content.current?.querySelector<HTMLElement>("mark[data-current]");
        if (!vp || !mark || revealed.current === reveal) return;
        revealed.current = reveal;
        const frame = vp.getBoundingClientRect();
        const r = mark.getBoundingClientRect();
        if (r.left < frame.left || r.right > frame.right) vp.scrollLeft += (r.left - frame.left - (frame.width - r.width) / 2) / scaleOf(vp);
    });

    const goTo = (index: number) => {
        const m = matches[index];
        if (!m) return;
        setCurrent({ line: rows[m.row], start: m.start });
        setReveal((n) => n + 1);
        announce(matchLabel(index + 1, matches.length), "polite", view.current);
    };
    // The first step goes to the first match from the top of the view, or the last one above it.
    const firstFromView = () => {
        const top = view.current ? topRow(view.current) : 0;
        const i = matches.findIndex((m) => m.row >= top);
        return i < 0 ? matches.length - 1 : i;
    };
    const step = (by: 1 | -1) => {
        if (!matches.length) return;
        if (at < 0) return goTo(firstFromView());
        goTo((at + by + matches.length) % matches.length);
    };

    const jump = () => {
        stuck.current = true;
        setAway(false);
        setSeenUpTo(lines.length);
        const vp = view.current;
        if (vp) glideTo(endOf(vp));
        // The button goes, so focus moves to the log it scrolled.
        vp?.focus({ preventScroll: true });
    };

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (SCROLL_KEYS.has(e.key) && (e.key !== " " || e.target === e.currentTarget)) letGo();
    };

    const fresh = useMemo(() => {
        // Rows are in line order, so the new ones are a tail.
        let lo = 0, hi = rows.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (rows[mid] < seenUpTo) lo = mid + 1;
            else hi = mid;
        }
        return rows.length - lo;
    }, [rows, seenUpTo]);

    const marksByRow = useMemo(() => {
        const map = new Map<number, Match[]>();
        for (const m of matches) if (m.row >= start && m.row < end) map.set(m.row, [...(map.get(m.row) ?? []), m]);
        return map;
    }, [matches, start, end]);
    const currentMatch = matches[at];

    const found = !query ? undefined : !matches.length ? noMatchLabel : at < 0 ? countLabel(matches.length) : matchLabel(at + 1, matches.length);
    const cols = {
        "--bey-log-time": `${widths.time}ch`,
        "--bey-log-source": `${widths.source}ch`,
        "--bey-log-message": `${widths.message}ch`,
        "--bey-log-gaps": 1 + Number(widths.time > 0) + Number(widths.source > 0),
    } as CSSProperties;

    const drawn: ReactNode[] = [];
    for (let row = start; row < end; row++) {
        const line = lines[rows[row]];
        const level = levelOf(line);
        const Glyph = GLYPHS[level];
        drawn.push(
            <div key={rows[row]} className="beyLogViewer__row" data-level={level} style={{ transform: `translateY(${row * size}px)` }}>
                {widths.time > 0 && <span className="beyLogViewer__time">{line.time}</span>}
                <span className="beyLogViewer__level">
                    <Glyph />
                    <span className="sr-only">{names[level]}</span>
                </span>
                {widths.source > 0 && <span className="beyLogViewer__source" title={line.source}>{line.source}</span>}
                <span className="beyLogViewer__message">{paint(parsed(line).runs, marksByRow.get(row) ?? [], currentMatch)}</span>
            </div>,
        );
    }

    return (
        <div {...rest} ref={ref} className={cx("beyLogViewer", disabled && "deactive", className)} style={{ ...cols, ...style }}>
            {toolbar && <div className="beyLogViewer__bar">
                <FilterChips
                    clearable={false}
                    className="beyLogViewer__levels"
                    size="sm"
                    label={filterLabel}
                    value={[...levels]}
                    onValueChange={(next) => setLevels(LOG_LEVELS.filter((l) => next.includes(l)))}
                    disabled={disabled}
                    options={LOG_LEVELS.map((l) => {
                        const Glyph = GLYPHS[l];
                        return { value: l, label: names[l], icon: <Glyph />, count: counts[l] };
                    })}
                />
                <div className="beyLogViewer__find">
                    <Input
                        className="beyLogViewer__search"
                        label={searchLabel}
                        icon={<SearchGlyph />}
                        clearable
                        value={query}
                        onChange={(e) => {
                            setQuery(e.target.value);
                            setCurrent(null);
                        }}
                        onKeyDown={(e) => {
                            if (e.key !== "Enter" || composing(e)) return;
                            e.preventDefault();
                            step(e.shiftKey ? -1 : 1);
                        }}
                        suffix={found}
                        disabled={disabled}
                    />
                    <Button tone="field" shape="square" className="beyLogViewer__previous" icon={<ChevronGlyph />} label={previousLabel} disabled={disabled || !matches.length} onClick={() => step(-1)} />
                    <Button tone="field" shape="square" icon={<ChevronGlyph />} label={nextLabel} disabled={disabled || !matches.length} onClick={() => step(1)} />
                </div>
            </div>}
            <div className="beyLogViewer__body">
                <div
                    ref={view}
                    role="log"
                    // Every line read out as it arrives would drown everything else.
                    aria-live="off"
                    aria-label={label}
                    tabIndex={0}
                    className="beyLogViewer__view scroll-contain"
                    onScroll={onScroll}
                    onKeyDown={onKeyDown}
                    onWheel={letGo}
                    onTouchStart={letGo}
                    onPointerDown={(e) => e.target === e.currentTarget && letGo()}
                >
                    {rows.length ? (
                        <div ref={content} className="beyLogViewer__content" style={{ blockSize: rows.length * size }}>
                            {drawn}
                        </div>
                    ) : (
                        <div className="beyLogViewer__empty">{lines.length ? <EmptyState title={hiddenLabel(lines.length)} /> : (empty ?? <EmptyState title={emptyLabel} />)}</div>
                    )}
                </div>
                <AnimatePresence>
                    {away && rows.length > 0 && (
                        <motion.div key="jump" className="beyLogViewer__jump" initial={HIDDEN} animate={SHOWN} exit={{ ...HIDDEN, transition: springs.exit }} transition={springs.popover}>
                            {fresh ? (
                                <Button tone="secondary" size="sm" icon={<ChevronGlyph />} aria-label={`${newestLabel}, ${newLabel(fresh)}`} onClick={jump}>
                                    {newLabel(fresh)}
                                </Button>
                            ) : (
                                <Button tone="secondary" size="sm" shape="square" icon={<ChevronGlyph />} label={newestLabel} onClick={jump} />
                            )}
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </div>
    );
}
