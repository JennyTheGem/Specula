"use client";

import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type ComponentProps } from "react";

import { onVisibility } from "../../animate/loopGate";
import { ownerDocument } from "../../dom";
import { formatRelative, type RelativeOptions } from "../../format/formatters";
import { useLocale, useTimeZone } from "../../settings/locale";
import { cx, useMergedRef } from "../../utils";
import "./relativeTime.css";

export type RelativeTimeProps = {
    /** The moment to describe: a Date, a timestamp in ms, or a string Date can parse. */
    date: Date | number | string;
    /** A BCP 47 tag, or a list. Defaults to the Provider's, else the browser's. */
    locale?: string | string[];
    /** `"auto"` says "yesterday" and "now", `"always"` says "1 day ago". */
    numeric?: "auto" | "always";
    /** How long the unit reads: "3 minutes", "3 min." or "3m". */
    unitDisplay?: "long" | "short" | "narrow";
    /** Past this many ms from now, the absolute date shows instead. */
    threshold?: number;
    /** How the absolute date reads past the threshold. */
    dateFormat?: Intl.DateTimeFormatOptions;
    /** How the absolute date reads in the title. Pass `title` to replace it. */
    titleFormat?: Intl.DateTimeFormatOptions;
} & Omit<ComponentProps<"time">, "children" | "dateTime">;

export type RelativeFormatOptions = RelativeOptions;

const noSubscribe = () => () => {};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const toTime = (date: RelativeTimeProps["date"]) => new Date(date).getTime();

/** How long until a label this far from now can read differently. */
function tickDelay(diff: number) {
    const distance = Math.abs(diff);
    if (distance < MINUTE) return SECOND;
    if (distance < HOUR) return 15 * SECOND;
    if (distance < DAY) return 5 * MINUTE;
    return HOUR;
}

// One timer for every instance in a document, set for whichever is due first.
type Entry = { at: number; due: number; update: (now: number) => void };
type Clock = { doc: Document; entries: Set<Entry>; timer?: ReturnType<typeof setTimeout>; stop: () => void };
const clocks = new Map<Document, Clock>();

const dueAfter = (at: number, now: number) => now + tickDelay(at - now);

function schedule(clock: Clock) {
    clearTimeout(clock.timer);
    clock.timer = undefined;
    if (clock.doc.hidden) return;
    let due = Infinity;
    for (const entry of clock.entries) due = Math.min(due, entry.due);
    if (due < Infinity) clock.timer = setTimeout(() => tick(clock), Math.max(0, due - Date.now()));
}

function tick(clock: Clock) {
    const now = Date.now();
    for (const entry of clock.entries) {
        if (entry.due > now) continue;
        entry.update(now);
        entry.due = dueAfter(entry.at, now);
    }
    schedule(clock);
}

function clockOf(doc: Document): Clock {
    const running = clocks.get(doc);
    if (running) return running;
    // A hidden tab runs no timer. Coming back refreshes every label, settled ones too.
    const stop = onVisibility(() => {
        if (!doc.hidden) for (const entry of clock.entries) entry.due = 0;
        schedule(clock);
    }, doc);
    const clock: Clock = { doc, entries: new Set(), stop };
    clocks.set(doc, clock);
    return clock;
}

function watch(at: number, update: (now: number) => void, doc: Document) {
    // Due at once, so a changed date never shows with an old clock.
    const entry: Entry = { at, update, due: 0 };
    const clock = clockOf(doc);
    clock.entries.add(entry);
    schedule(clock);
    return () => {
        clock.entries.delete(entry);
        if (!clock.entries.size) {
            clock.stop();
            clocks.delete(doc);
        }
        schedule(clock);
    };
}

/** A date as "3 minutes ago", kept current. Never a live region, so it stays quiet. */
export default function RelativeTime({
    date, locale: localeProp, numeric = "auto", unitDisplay = "long", threshold,
    dateFormat = { dateStyle: "medium" }, titleFormat = { dateStyle: "long", timeStyle: "short" },
    className, ref, ...rest
}: RelativeTimeProps) {
    const locale = useLocale(localeProp);
    const timeZone = useTimeZone();
    const client = useSyncExternalStore(noSubscribe, () => true, () => false);
    const at = toTime(date);
    const valid = Number.isFinite(at);
    const [now, setNow] = useState(Date.now);
    const box = useRef<HTMLTimeElement>(null);
    const setBox = useMergedRef(box, ref);

    useEffect(() => (valid ? watch(at, setNow, ownerDocument(box.current)) : undefined), [at, valid]);

    if (!valid) return <time className={cx("beyRelativeTime", className)} {...rest} ref={setBox} />;

    const moment = new Date(at);
    const absolute = threshold !== undefined && Math.abs(at - now) > threshold;
    return (
        <time
            dateTime={moment.toISOString()}
            title={moment.toLocaleString(locale, { timeZone, ...titleFormat })}
            className={cx("beyRelativeTime", className)}
            suppressHydrationWarning
            {...rest}
            ref={setBox}
        >
            {/* Hydration keeps the server's text, which can be old on a prebuilt page, so it is drawn fresh after. */}
            <Fragment key={String(client)}>
                {absolute ? moment.toLocaleString(locale, { timeZone, ...dateFormat }) : formatRelative(at, now, { locale, numeric, unitDisplay })}
            </Fragment>
        </time>
    );
}
