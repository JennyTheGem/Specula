"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";

import { eventTarget, ownerWindow } from "../../dom";
import { AlertGlyph, CloseGlyph, UploadGlyph } from "../../icon/statusGlyphs";
import { announce } from "../../state/announce";
import { useDisabled } from "../../state/disabled";
import { useStatus, type Status } from "../../state/status";
import TruncateMiddle from "../../text/truncateMiddle/TruncateMiddle";
import Button from "../button/Button";
import { useStatusMarks } from "../button/statusMarks";
import FileButton from "../fileButton/FileButton";
import { cx, mergeRef, useFormReset } from "../../utils";
import { formatSize, sortFiles, type FileRejection } from "./sortFiles";
import "./fileDropZone.css";

export type FileDropZoneProps = {
    /** File types it takes, as on a native input: "image/*", ".pdf,.docx". Checked on drop and on pick. */
    accept?: string;
    /** Takes several files. Each drop, pick or paste adds to the ones held, and the same file twice counts once. Without it, a
     *  drop of three keeps the first and leaves out the rest. */
    multiple?: boolean;
    /** The largest file it takes, in bytes. 5_000_000 is 5 MB. */
    maxSize?: number;
    /** With multiple, the most files it holds. What does not fit is left out with the reason "count". */
    maxFiles?: number;
    /** Lists the held files, each with its size and a button that removes it. The button above then only counts them. */
    fileList?: boolean;
    /** Each remove button's name. */
    removeLabel?: (name: string) => string;
    /** Announced after a file is removed. */
    removedLabel?: (name: string) => string;
    /** Submits the files with a form. */
    name?: string;
    /** Blocks form submit until a file is added. A required Field sets it for you. */
    required?: boolean;
    /** Refuses drops and disables the button, the clear and the input. */
    disabled?: boolean;
    /** Marks the files as failing validation. Inside a Field, its `error` does this. */
    invalid?: boolean;
    /** Controlled files. Leave out to let the zone hold them. */
    value?: File[];
    /** The accepted files after a drop or pick, or [] when cleared. Returning a promise shows loading, then success or error. */
    onFiles?: (files: File[]) => void | Promise<unknown>;
    /** What was left out, each with a reason: "type", "size" or "count". */
    onReject?: (rejected: FileRejection[]) => void;
    /** Externally driven status. A promise from onFiles drives this on its own. */
    status?: Status;
    /** The big mark above the text. Any React node, null or false for none. */
    icon?: ReactNode;
    /** False drops the button inside: the whole zone is the control. It takes the focus, is named by dropLabel, opens the picker
     *  on Enter or Space and shows the outcome itself. */
    button?: boolean;
    /** "Drop a file here", or "Drop files here" with multiple. Without the button it says the zone can be chosen from too. */
    dropLabel?: ReactNode;
    /** The button text. "Choose file", or "Choose files" with multiple. */
    buttonLabel?: ReactNode;
    /** Passed to the File Button inside as its maxNames. */
    maxNames?: number;
    /** Passed to the File Button inside as its text for no files. */
    noneLabel?: string;
    /** Passed to the File Button inside to word the file count. */
    countLabel?: (count: number) => string;
    /** Announced after files are added. */
    chosenLabel?: (files: File[]) => string;
    /** Shown and announced when files are not taken. */
    rejectedLabel?: (rejected: FileRejection[]) => string;
    /** Passed to the File Button inside as the name of its clear button. */
    clearLabel?: string;
    /** Passed to the File Button inside as its clearedLabel. */
    clearedLabel?: string;
    /** Passed to the File Button inside as its missingLabel. */
    missingLabel?: string;
    /** Announced when onFiles resolves. Say what happened: "Uploaded", "Imported". */
    successLabel?: string;
    /** Announced when onFiles rejects. */
    errorLabel?: string;
    /** The hidden file input, for form libraries that register it. */
    inputRef?: Ref<HTMLInputElement>;
    ref?: Ref<HTMLLabelElement>;
} & Omit<ComponentProps<"label">, "children" | "ref" | "htmlFor">;

const sameFile = (a: File, b: File) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

// A key per File object, so a row keeps its element (and focus) when one before it goes.
const keys = new WeakMap<File, number>();
let nextKey = 0;
const keyOf = (file: File) => keys.get(file) ?? (keys.set(file, ++nextKey), nextKey);

const hasFiles = (event: { dataTransfer: DataTransfer | null }) => Array.from(event.dataTransfer?.types ?? []).includes("Files");

const readEntry = (entry: FileSystemFileEntry) => new Promise<File>((done, fail) => entry.file(done, fail));
const readBatch = (reader: FileSystemDirectoryReader) => new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail));

/**
 * Every file in a drop, folders opened all the way down: at once without a folder, else a promise.
 * Call it during the drop event, before the browser empties the transfer.
 */
export function droppedFiles(data: DataTransfer): File[] | Promise<File[]> {
    const files = Array.from(data.files);
    const entries = Array.from(data.items ?? [], (item) => item.webkitGetAsEntry?.() ?? null);
    if (!entries.some((e) => e?.isDirectory)) return files;
    const out: File[] = [];
    const walk = async (entry: FileSystemEntry): Promise<void> => {
        if (entry.isFile) out.push(await readEntry(entry as FileSystemFileEntry));
        else if (entry.isDirectory) {
            const reader = (entry as FileSystemDirectoryEntry).createReader();
            // A folder is read in batches until one comes back empty.
            for (let batch = await readBatch(reader); batch.length; batch = await readBatch(reader)) {
                for (const child of batch) await walk(child);
            }
        }
    };
    return entries
        .reduce<Promise<void>>((done, entry) => done.then(() => (entry ? walk(entry) : undefined)), Promise.resolve())
        .then(() => out, () => files);
}

// While a zone is mounted, a file let go beside it must not open in its tab or window.
// Zones and other drop targets cancel their own events first, so only strays reach here.
// A native file input takes a drop without cancelling, so it is left alone.
const zones = new WeakMap<Window, number>();
const refuseStray = (event: DragEvent) => {
    if (event.defaultPrevented || !hasFiles(event) || eventTarget(event)?.closest?.('input[type="file"]')) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
};
const guardStrays = (view: Window) => {
    const count = (by: number) => {
        const n = (zones.get(view) ?? 0) + by;
        zones.set(view, n);
        return n;
    };
    if (count(1) === 1) {
        view.addEventListener("dragover", refuseStray);
        view.addEventListener("drop", refuseStray);
    }
    return () => {
        if (count(-1) > 0) return;
        view.removeEventListener("dragover", refuseStray);
        view.removeEventListener("drop", refuseStray);
    };
};

export default function FileDropZone({
    accept,
    multiple = false,
    maxSize,
    maxFiles,
    fileList = false,
    removeLabel = (file) => `Remove ${file}`,
    removedLabel = (file) => `${file} removed`,
    name,
    required,
    disabled: disabledProp = false,
    invalid,
    value,
    onFiles,
    onReject,
    status: statusProp,
    icon = <UploadGlyph />,
    button = true,
    dropLabel,
    buttonLabel,
    maxNames,
    noneLabel,
    countLabel,
    chosenLabel = (files) => (files.length === 1 ? `${files[0].name} added` : `${files.length} files added`),
    rejectedLabel,
    clearLabel,
    clearedLabel,
    missingLabel,
    successLabel = "Done",
    errorLabel = "Failed",
    inputRef,
    ref,
    className,
    onClick,
    onDragEnter,
    onDragOver,
    onDragLeave,
    onDrop,
    onPaste,
    "aria-describedby": describedBy,
    ...rest
}: FileDropZoneProps) {
    const disabled = useDisabled(disabledProp);
    const zone = useRef<HTMLLabelElement>(null);
    const setZone = useMemo(() => mergeRef(zone, ref), [ref]);
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel }, zone);
    const busy = status === "loading";
    const closed = disabled || busy;
    const depth = useRef(0);
    const [over, setOver] = useState(false);
    const [held, setHeld] = useState<File[]>([]);
    const [rejected, setRejected] = useState<FileRejection[]>([]);
    const files = value ?? held;
    // The files now, for a folder drop that finishes reading after a later render.
    const latest = useRef({ files, closed });
    useLayoutEffect(() => {
        latest.current = { files, closed };
    });
    const removers = useRef(new Map<File, HTMLElement>());
    const auto = useId();
    const inputId = `${auto}input`;
    const rejectedId = `${auto}rejected`;
    const prompt = dropLabel ?? (button ? (multiple ? "Drop files here" : "Drop a file here") : multiple ? "Drop files here or choose them" : "Drop a file here or choose one");
    // Without the button the zone shows the status itself, as a glyph and a ring.
    const marks = useStatusMarks(button ? "idle" : status, "beyFileDrop__mark");

    useEffect(() => guardStrays(ownerWindow(zone.current)), []);
    // A folder still being read after unmount takes nothing.
    useEffect(() => () => {
        latest.current.closed = true;
    }, []);

    const describe =
        rejectedLabel ??
        ((list: FileRejection[]) => {
            const one = list.length === 1;
            const subject = one ? list[0].file.name : `${list.length} files`;
            const reasons = new Set(list.map((r) => r.reason));
            if (reasons.size > 1) return `${subject} were not added`;
            if (reasons.has("size")) return `${subject} ${one ? "is" : "are"} over ${formatSize(maxSize ?? 0)}`;
            if (reasons.has("count")) return `${multiple ? `Up to ${maxFiles} files` : "One file at a time"}: ${subject} ${one ? "was" : "were"} left out`;
            return one ? `${subject} is not an accepted file type` : `${subject} are not accepted file types`;
        });

    // form.reset() empties the input without a change event.
    // The label's form is its file input's.
    useFormReset(zone, () => {
        setHeld([]);
        setRejected([]);
    });

    const take = (incoming: File[]) => {
        if (incoming.length === 0) {
            setRejected([]);
            if (value === undefined) setHeld([]);
            observe(onFiles?.([]));
            return;
        }
        const now = latest.current.files;
        // With multiple, new files join the held ones; the same file twice counts once.
        const kept = multiple ? now : [];
        const fresh = multiple ? incoming.filter((f) => !now.some((h) => sameFile(h, f))) : incoming;
        const sorted = sortFiles(fresh, { accept, multiple, maxSize, maxFiles, held: kept.length });
        const next = [...kept, ...sorted.accepted];
        setRejected(sorted.rejected);
        if (value === undefined) setHeld(next);
        // Nothing taken: the input goes back to the files held, or a lone pick would submit.
        const input = zone.current?.querySelector<HTMLInputElement>('input[type="file"]');
        if (!next.length && input) input.value = "";
        if (sorted.accepted.length) announce(chosenLabel(sorted.accepted), "polite", zone.current);
        if (sorted.rejected.length) {
            announce(describe(sorted.rejected), "assertive", zone.current);
            onReject?.(sorted.rejected);
        }
        if (sorted.accepted.length || (!multiple && now.length)) observe(onFiles?.(next));
    };

    const removeFile = (file: File) => {
        if (closed) return;
        const i = files.indexOf(file);
        const next = files.filter((f) => f !== file);
        // Before the row leaves: the next row's button, else the one before, else the zone's own control.
        const to = next[i] ?? next[i - 1];
        (to ? removers.current.get(to) : zone.current?.querySelector<HTMLElement>(".beyFileBtn__trigger, .beyFileBtn__input"))?.focus();
        setRejected([]);
        if (value === undefined) setHeld(next);
        announce(removedLabel(file.name), "polite", zone.current);
        observe(onFiles?.(next));
    };

    const leave = () => {
        depth.current = 0;
        setOver(false);
    };

    return (
        <label
            {...rest}
            ref={setZone}
            // Without the button the input comes first inside, so the label finds it alone.
            htmlFor={button ? inputId : undefined}
            className={cx("beyFileDrop", !button && "beyFileDrop--bare", over && !closed && "beyFileDrop--over", disabled && "beyFileDrop--disabled", busy && "beyFileDrop--busy", className)}
            data-bey-status={button || status === "idle" ? undefined : status}
            onClick={(event) => {
                onClick?.(event);
                // The label opens the input directly, past the button's own busy check.
                if (busy) event.preventDefault();
            }}
            onDragEnter={(event) => {
                onDragEnter?.(event);
                if (!hasFiles(event)) return;
                depth.current += 1;
                if (!closed) setOver(true);
            }}
            onDragOver={(event) => {
                onDragOver?.(event);
                if (!hasFiles(event)) return;
                // Always cancelled, or a refused drop would open the file in the tab.
                event.preventDefault();
                event.dataTransfer.dropEffect = closed ? "none" : "copy";
            }}
            onDragLeave={(event) => {
                onDragLeave?.(event);
                if (!hasFiles(event)) return;
                depth.current = Math.max(0, depth.current - 1);
                if (depth.current === 0) setOver(false);
            }}
            onDrop={(event) => {
                onDrop?.(event);
                if (!hasFiles(event)) return;
                event.preventDefault();
                leave();
                if (closed) return;
                const got = droppedFiles(event.dataTransfer);
                if (Array.isArray(got)) take(got);
                // A folder is read after the event: the zone may have closed meanwhile.
                else void got.then((all) => !latest.current.closed && take(all));
            }}
            onPaste={(event) => {
                onPaste?.(event);
                const pasted = Array.from(event.clipboardData.files);
                if (event.defaultPrevented || closed || !pasted.length) return;
                event.preventDefault();
                take(pasted);
            }}
        >
            {icon != null && icon !== false && (
                <span className={cx("beyFileDrop__glyph", disabled && "deactive")} aria-hidden="true">
                    {icon}
                </span>
            )}
            {marks && <span className="beyFileDrop__marks">{marks}</span>}
            {button && <span className={cx("beyFileDrop__prompt", disabled && "deactive")}>{prompt}</span>}
            <FileButton
                trigger={button}
                className="beyFileDrop__button"
                inputRef={inputRef}
                inputId={inputId}
                accept={accept}
                enforce={false}
                multiple={multiple}
                name={name}
                required={required}
                disabled={disabled}
                invalid={invalid}
                value={files}
                onChange={take}
                status={status}
                // The list names each file, so the button only counts them.
                maxNames={fileList ? 0 : maxNames}
                noneLabel={noneLabel}
                countLabel={countLabel}
                // The zone announces what it took, after its own checks.
                chosenLabel={() => ""}
                clearLabel={clearLabel}
                clearedLabel={clearedLabel}
                missingLabel={missingLabel}
                aria-describedby={cx(rejected.length > 0 && rejectedId, describedBy) || undefined}
            >
                {button ? buttonLabel : prompt}
            </FileButton>
            {fileList && files.length > 0 && (
                // A press on a row is not a press on the zone, so it never opens the picker.
                <ul className="beyFileDrop__files" onClick={(event) => event.preventDefault()}>
                    {files.map((file) => (
                        <li key={keyOf(file)} className="beyFileDrop__file">
                            <TruncateMiddle className="beyFileDrop__fileName" text={file.name} />
                            <span className="beyFileDrop__fileSize">{formatSize(file.size)}</span>
                            <Button
                                ref={(el) => {
                                    if (el) removers.current.set(file, el);
                                    else removers.current.delete(file);
                                }}
                                tone="ghost"
                                shape="square"
                                size="sm"
                                icon={<CloseGlyph />}
                                label={removeLabel(file.name)}
                                disabled={disabled}
                                onClick={() => removeFile(file)}
                            />
                        </li>
                    ))}
                </ul>
            )}
            {rejected.length > 0 && (
                <span id={rejectedId} className="beyFileDrop__rejected">
                    <span className="beyFileDrop__rejectedGlyph">
                        <AlertGlyph />
                    </span>
                    {describe(rejected)}
                </span>
            )}
        </label>
    );
}
