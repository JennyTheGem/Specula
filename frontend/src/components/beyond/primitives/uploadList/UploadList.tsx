"use client";

import { useEffect, useId, useLayoutEffect, useRef, type ComponentProps, type ReactNode, type Ref } from "react";

import { AnimatePresence, motion, useIsPresent } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { formatBytes } from "../../format/formatters";
import { AlertGlyph, CheckGlyph, CloseGlyph, RefreshGlyph } from "../../icon/statusGlyphs";
import { useLocale } from "../../settings/locale";
import { announce } from "../../state/announce";
import TruncateMiddle from "../../text/truncateMiddle/TruncateMiddle";
import Button from "../button/Button";
import ProgressBar from "../progressBar/ProgressBar";
import { activeElement } from "../../dom";
import { cx, FOCUSABLE } from "../../utils";
import { isActive, type UploadItem, type UploadStatus } from "./uploads";
import "./uploadList.css";

export type UploadListProps = {
    /** The rows: { id, name, size, status, progress?, error? }. From useUploads, or held by your app. */
    items: readonly UploadItem[];
    /** Shows Cancel on queued and uploading rows. */
    onCancel?: (id: string) => void;
    /** Shows Retry on failed rows. */
    onRetry?: (id: string) => void;
    /** Shows Remove on done, failed and cancelled rows. Cancel and Remove are one button, so focus stays when an upload ends under it. */
    onRemove?: (id: string) => void;
    /** Shows Clear finished above the rows, for done and cancelled rows. Failed rows stay. */
    onClear?: () => void;
    /** Disables every action. */
    disabled?: boolean;
    /** Shown while there are no rows. Nothing by default: the drop zone beside it is the empty look. */
    empty?: ReactNode;
    /** The list's accessible name. */
    label?: string;
    /** How sizes read. 1000 based by default, like the File Drop Zone's limits. */
    formatSize?: (bytes: number) => string;
    /** The line above the rows. Cancelled rows do not count. */
    summaryLabel?: (done: number, total: number) => string;
    /** The status of a queued row. */
    queuedLabel?: string;
    /** Shown while uploading with no known progress. */
    uploadingLabel?: string;
    /** The status of a finished row. */
    doneLabel?: string;
    /** Shown when a failed row has no reason. */
    failedLabel?: string;
    /** The status of a cancelled row. */
    cancelledLabel?: string;
    /** Names the cancel action. */
    cancelLabel?: string;
    /** Names the retry action. */
    retryLabel?: string;
    /** Names the remove action. */
    removeLabel?: string;
    /** Names the clear action. */
    clearLabel?: string;
    /** Announced at once when a file fails. */
    failedAnnouncement?: (item: UploadItem) => string;
    /** Announced when nothing is left queued or uploading, if anything finished. */
    finishedLabel?: (done: number, failed: number) => string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "children">;

// Module constants, so the announce effect does not rerun on every render.
const SUMMARY = (done: number, total: number) => `${done} of ${total} uploaded`;
const FAILED = (item: UploadItem) => (item.error ? `${item.name} failed: ${item.error}` : `${item.name} failed`);
const FINISHED = (done: number, failed: number) => (failed ? `${done} of ${done + failed} files uploaded` : done === 1 ? "1 file uploaded" : `${done} files uploaded`);

function Row({ item, nameId, text, glyph, size, active, actions }: {
    item: UploadItem;
    nameId: string;
    text: string;
    glyph?: ReactNode;
    size: string;
    active: boolean;
    actions: ReactNode;
}) {
    const springs = useSprings();
    // A leaving row is gone for keys, pointers and screen readers at once.
    const present = useIsPresent();
    const own = useRef<HTMLLIElement>(null);
    useLayoutEffect(() => {
        own.current?.toggleAttribute("inert", !present);
    }, [present]);
    const progress = item.status === "done" ? 1 : item.progress;
    return (
        <motion.li
            ref={own}
            className="beyUploadList__row"
            data-upload-row={item.id}
            data-leaving={!present || undefined}
            aria-labelledby={nameId}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0, transition: springs.exit }}
            transition={springs.settle}
        >
            <div className="beyUploadList__item" data-status={item.status}>
                <div className="beyUploadList__main">
                    <TruncateMiddle id={nameId} className="beyUploadList__name" text={item.name} />
                    <div className="beyUploadList__meta">
                        <span className="beyUploadList__size">{size}</span>
                        <span className="beyUploadList__status">
                            {glyph && <span className="beyUploadList__glyph" aria-hidden="true">{glyph}</span>}
                            {text}
                        </span>
                    </div>
                    {/* Kept while finished, so the row never changes height; it fades and leaves the tree. */}
                    <div className="beyUploadList__bar" data-shown={active || undefined} aria-hidden={!active || undefined}>
                        <ProgressBar size="sm" value={progress === undefined ? undefined : progress * 100} aria-labelledby={nameId} />
                    </div>
                </div>
                <div className="beyUploadList__actions">{actions}</div>
            </div>
        </motion.li>
    );
}

/** Files on their way up, each with its own progress, Retry and Cancel. Pairs with useUploads and the File Drop Zone. */
export default function UploadList({
    items,
    onCancel,
    onRetry,
    onRemove,
    onClear,
    disabled = false,
    empty = null,
    label = "Uploads",
    formatSize: sizeProp,
    summaryLabel = SUMMARY,
    queuedLabel = "Waiting",
    uploadingLabel = "Uploading",
    doneLabel = "Uploaded",
    failedLabel = "Failed",
    cancelledLabel = "Cancelled",
    cancelLabel = "Cancel",
    retryLabel = "Retry",
    removeLabel = "Remove",
    clearLabel = "Clear finished",
    failedAnnouncement = FAILED,
    finishedLabel = FINISHED,
    className,
    ref,
    ...rest
}: UploadListProps) {
    const locale = useLocale();
    const formatSize = sizeProp ?? ((bytes: number) => formatBytes(bytes, { base: 1000, locale }));
    const uid = useId();
    const list = useRef<HTMLUListElement>(null);

    // Failures are announced one by one, successes once for the whole batch.
    const seen = useRef<Map<string, UploadStatus> | null>(null);
    const batch = useRef(new Set<string>());
    useEffect(() => {
        const was = seen.current;
        seen.current = new Map(items.map((item) => [item.id, item.status]));
        if (!was) return;
        for (const item of items) {
            if (was.get(item.id) === item.status) continue;
            batch.current.add(item.id);
            if (item.status === "failed") announce(failedAnnouncement(item), "assertive", list.current);
        }
        if (batch.current.size && !items.some(isActive)) {
            // Counted by where each file ended, so a retried failure that went through counts once, as done.
            const ended = items.filter((item) => batch.current.has(item.id));
            const done = ended.filter((item) => item.status === "done").length;
            if (done) announce(finishedLabel(done, ended.filter((item) => item.status === "failed").length), "polite", list.current);
            batch.current = new Set();
        }
    }, [items, failedAnnouncement, finishedLabel]);

    // Focus in a removed row moves to the next row's last action, else the one before, else the list.
    const handOff = (id: string) => {
        const el = list.current;
        const rows = Array.from(el?.querySelectorAll<HTMLElement>("[data-upload-row]:not([data-leaving])") ?? []);
        const i = rows.findIndex((row) => row.getAttribute("data-upload-row") === id);
        if (!el || i < 0 || !rows[i].contains(activeElement(el))) return;
        const next = rows[i + 1] ?? rows[i - 1];
        const actions = Array.from(next?.querySelectorAll<HTMLElement>(`.beyUploadList__actions :is(${FOCUSABLE})`) ?? []);
        (actions.at(-1) ?? el).focus({ preventScroll: true });
    };

    const done = items.filter((item) => item.status === "done").length;
    const total = items.filter((item) => item.status !== "cancelled").length;
    const clearable = items.some((item) => item.status === "done" || item.status === "cancelled");

    return (
        <div {...rest} ref={ref} className={cx("beyUploadList", className)}>
            {items.length > 0 && (
                <div className="beyUploadList__head">
                    <span className="beyUploadList__summary">{total > 0 && summaryLabel(done, total)}</span>
                    {onClear && (
                        // Stays focusable when there is nothing left to clear, so focus is not lost.
                        <Button
                            tone="ghost"
                            size="sm"
                            disabled={disabled || !clearable}
                            focusableWhenDisabled
                            onClick={() => {
                                // Clearing every row takes this button with it, so focus moves to the list first.
                                if (!items.some((item) => item.status !== "done" && item.status !== "cancelled")) list.current?.focus({ preventScroll: true });
                                onClear();
                            }}
                        >
                            {clearLabel}
                        </Button>
                    )}
                </div>
            )}
            <ul ref={list} className="beyUploadList__list" aria-label={label} tabIndex={-1}>
                <AnimatePresence initial={false}>
                    {items.map((item) => {
                        const active = isActive(item);
                        const nameId = `${uid}${item.id}`;
                        const xLabel = active ? cancelLabel : removeLabel;
                        const onX = active ? onCancel : onRemove;
                        const text =
                            item.status === "queued" ? queuedLabel
                            : item.status === "uploading" ? (item.progress === undefined ? uploadingLabel : `${Math.round(item.progress * 100)}%`)
                            : item.status === "done" ? doneLabel
                            : item.status === "failed" ? item.error ?? failedLabel
                            : cancelledLabel;
                        const glyph = item.status === "done" ? <CheckGlyph /> : item.status === "failed" ? <AlertGlyph /> : undefined;
                        const actions = (
                            <>
                                {item.status === "failed" && onRetry && (
                                    <Button
                                        key="retry"
                                        tone="ghost"
                                        size="sm"
                                        icon={<RefreshGlyph />}
                                        disabled={disabled}
                                        aria-describedby={nameId}
                                        onClick={(event) => {
                                            // Retry leaves with the failure, so focus moves to the row's Cancel first, or the list without one.
                                            const row = event.currentTarget.closest(".beyUploadList__actions");
                                            ((onCancel && row?.querySelector<HTMLElement>("[data-upload-x]")) || list.current)?.focus({ preventScroll: true });
                                            onRetry(item.id);
                                        }}
                                    >
                                        {retryLabel}
                                    </Button>
                                )}
                                {onX && (
                                    // One button for Cancel and Remove, so focus stays when an upload ends under it.
                                    <Button
                                        key="x"
                                        tone="ghost"
                                        size="sm"
                                        shape="square"
                                        icon={<CloseGlyph />}
                                        label={xLabel}
                                        disabled={disabled}
                                        aria-describedby={nameId}
                                        data-upload-x=""
                                        onClick={() => {
                                            if (!active) handOff(item.id);
                                            onX(item.id);
                                        }}
                                    />
                                )}
                            </>
                        );
                        return (
                            <Row key={item.id} item={item} nameId={nameId} text={text} glyph={glyph} size={formatSize(item.size)} active={active} actions={actions} />
                        );
                    })}
                </AnimatePresence>
            </ul>
            {items.length === 0 && empty}
        </div>
    );
}
