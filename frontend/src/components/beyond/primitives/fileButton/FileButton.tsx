"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent, type ComponentProps, type ReactNode, type Ref } from "react";

import { CloseGlyph } from "../../icon/statusGlyphs";
import { formatBytes } from "../../format/formatters";
import { useLocale } from "../../settings/locale";
import { announce } from "../../state/announce";
import { useStatus, type Status } from "../../state/status";
import TruncateMiddle from "../../text/truncateMiddle/TruncateMiddle";
import Button, { type ButtonShape, type ButtonSize, type ButtonTone } from "../button/Button";
import { useFieldControl } from "../field/fieldContext";
import { cx, firstInvalid, useMergedRef, useFormReset } from "../../utils";
import { accepts } from "./accepts";
import "./fileButton.css";

/** A picked file that was not taken. `message` is what validate returned. */
export type FileRejection = { file: File; reason: "type" | "size" | "validate"; message?: string };

export type FileButtonProps = {
    /** File types, as on a native input: "image/*" or ".pdf,.docx". Offered by the picker and also enforced on what comes back. */
    accept?: string;
    /** Lets people pick several files at once. The default text becomes "Choose files". */
    multiple?: boolean;
    /** Largest file taken, in bytes. */
    maxSize?: number;
    /** Checks each file after accept and maxSize. Return a message to reject it, or null to take it. */
    validate?: (file: File) => string | null;
    /** The refused files with a reason ("type", "size" or "validate", plus the message). Files of the same pick that pass still go to onChange. */
    onReject?: (rejected: FileRejection[]) => void;
    /** False skips the accept, maxSize and validate checks, for a parent that runs its own. */
    enforce?: boolean;
    /** Submits the picked files with a form. */
    name?: string;
    /** Blocks form submit until a file is picked. A required Field sets it for you. */
    required?: boolean;
    /** Opens the camera on phones: "user" or "environment". */
    capture?: "user" | "environment";
    /** Disables the button, the clear and the input, so nothing submits. */
    disabled?: boolean;
    /** Marks the pick as failing validation. Inside a Field, its `error` does this. */
    invalid?: boolean;
    /** Controlled files. Leave out to let the button hold them. */
    value?: File[];
    /** The taken files of a pick, or [] when every file is refused, on clear and on form reset. Controlled, a change you do not
     *  take never reaches the form. A returned promise shows loading, then success or error. */
    onChange?: (files: File[]) => void | Promise<unknown>;
    /** Externally driven status. A promise from onChange drives this on its own. */
    status?: Status;
    /** The button text. "Choose file", or "Choose files" with multiple. */
    children?: ReactNode;
    /** False drops the button: the input itself takes focus and the text becomes its name. For a parent that draws the target and
     *  its focus ring, like File Drop Zone with button={false}. */
    trigger?: boolean;
    /** The icon of the Button that opens the picker. */
    icon?: ReactNode;
    /** The tone of the Button that opens the picker. */
    tone?: ButtonTone;
    /** The size of the Button that opens the picker. */
    size?: ButtonSize;
    /** The shape of the Button that opens the picker. */
    shape?: ButtonShape;
    /** Names are listed up to this many files, past it only the count shows. */
    maxNames?: number;
    /** False draws only the button: no names, no "No file chosen" and no clear. For an app that shows the files itself. The
     *  button's description still says what is picked. */
    showPicked?: boolean;
    /** Shown while nothing is picked. */
    noneLabel?: string;
    /** The summary past maxNames. */
    countLabel?: (count: number) => string;
    /** Announced after a pick. */
    chosenLabel?: (files: File[]) => string;
    /** Announced when files are refused. Gets the list, each with its reason, so it can name it. The button turns invalid until
     *  the next pick or clear. */
    rejectedLabel?: (rejected: FileRejection[]) => string;
    /** The clear button's name. */
    clearLabel?: string;
    /** Announced after a clear. */
    clearedLabel?: string;
    /** Announced when a required button blocks submit. */
    missingLabel?: string;
    /** Announced when onChange resolves. Say what happened: "Uploaded", "Imported". */
    successLabel?: string;
    /** Announced when onChange rejects. */
    errorLabel?: string;
    /** The hidden <input type="file">, for form libraries that register it. */
    inputRef?: Ref<HTMLInputElement>;
    /** Id of the hidden input, so a <label> around a larger area can open the picker. */
    inputId?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "onChange" | "ref">;

const sameFiles = (list: FileList | null, files: File[]) =>
    (list?.length ?? 0) === files.length && files.every((file, i) => list?.[i] === file);

export default function FileButton({
    accept,
    multiple = false,
    maxSize,
    validate,
    onReject,
    enforce = true,
    name,
    required: requiredProp,
    capture,
    disabled = false,
    invalid: invalidProp,
    value,
    onChange,
    status: statusProp,
    children,
    trigger: hasTrigger = true,
    icon,
    tone = "secondary",
    size,
    shape,
    maxNames = 3,
    showPicked = true,
    noneLabel = "No file chosen",
    countLabel = (count) => `${count} ${count === 1 ? "file" : "files"}`,
    chosenLabel = (files) => (files.length === 1 ? `${files[0].name} chosen` : `${files.length} files chosen`),
    rejectedLabel: rejectedProp,
    clearLabel = "Clear selection",
    clearedLabel = "Selection cleared",
    missingLabel = "Choose a file first",
    successLabel = "Done",
    errorLabel = "Failed",
    inputRef,
    inputId,
    className,
    id,
    "aria-describedby": describedByProp,
    ...rest
}: FileButtonProps) {
    const locale = useLocale();
    const rejectedLabel: NonNullable<FileButtonProps["rejectedLabel"]> = rejectedProp ?? ((list) => {
        const [first] = list;
        const one = list.length === 1;
        const subject = one ? first.file.name : `${list.length} files`;
        if (list.some((r) => r.reason !== first.reason)) return `${subject} were not added`;
        if (first.reason === "size") return `${subject} ${one ? "is" : "are"} over ${formatBytes(maxSize ?? 0, { locale })}`;
        if (first.reason === "validate") return one ? `${first.file.name}: ${first.message}` : `${subject} were not added`;
        return one ? `${subject} is not an accepted file type` : `${subject} are not accepted file types`;
    });
    const field = useFieldControl({ id, invalid: invalidProp, required: requiredProp, "aria-describedby": describedByProp });
    const input = useRef<HTMLInputElement>(null);
    const setInput = useMergedRef(input, inputRef);
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel }, input);
    const busy = status === "loading";
    const trigger = useRef<HTMLElement>(null);
    const focusTarget = () => (hasTrigger ? trigger.current : input.current)?.focus();
    const [held, setHeld] = useState<File[]>([]);
    const [missing, setMissing] = useState(false);
    const [rejected, setRejected] = useState(false);
    // Bumped on every pick, so the names fade in fresh each time.
    const [pick, setPick] = useState(0);
    const files = value ?? held;
    const auto = useId();
    const textId = `${auto}text`;
    const pickedId = `${auto}picked`;
    const invalid = field.invalid || missing || rejected;

    // Keeps the real input in step with a controlled value, so the form submits what is shown.
    // Every render, so a pick or a reset the parent ignores is put back too.
    useEffect(() => {
        const node = input.current;
        if (!node || !value || sameFiles(node.files, value)) return;
        if (value.length === 0) {
            node.value = "";
            return;
        }
        try {
            const transfer = new DataTransfer();
            value.forEach((file) => transfer.items.add(file));
            node.files = transfer.files;
        } catch {
            // No DataTransfer constructor: the input keeps what the user last picked.
        }
    });

    const update = (next: File[]) => {
        if (value === undefined) setHeld(next);
        setMissing(false);
        setRejected(false);
        setPick((n) => n + 1);
        observe(onChange?.(next));
    };

    // form.reset() clears the input without a change event.
    useFormReset(input, () => {
        setMissing(false);
        setRejected(false);
        if (files.length) update([]);
    });

    const onPicked = (event: ChangeEvent<HTMLInputElement>) => {
        const picked = Array.from(event.target.files ?? []);
        const next: File[] = [];
        const refused: FileRejection[] = [];
        for (const file of picked) {
            if (enforce && !accepts(file, accept)) refused.push({ file, reason: "type" });
            else if (enforce && maxSize !== undefined && file.size > maxSize) refused.push({ file, reason: "size" });
            else {
                // Only for files that passed accept and maxSize.
                const message = enforce ? validate?.(file) : null;
                if (message) refused.push({ file, reason: "validate", message });
                else next.push(file);
            }
        }
        if (refused.length) {
            // The input holds only what was taken, so a form submits the same files.
            try {
                const transfer = new DataTransfer();
                next.forEach((file) => transfer.items.add(file));
                event.target.files = transfer.files;
            } catch {
                if (!next.length) event.target.value = "";
            }
        }
        if (next.length) announce(chosenLabel(next), "polite", input.current);
        else if (!refused.length) announce(clearedLabel, "polite", input.current);
        if (refused.length) announce(rejectedLabel(refused), "assertive", input.current);
        update(next);
        if (refused.length) {
            setRejected(true);
            onReject?.(refused);
        }
    };

    const clear = () => {
        if (busy || disabled) return;
        if (input.current) input.current.value = "";
        announce(clearedLabel, "polite", input.current);
        update([]);
        focusTarget();
    };

    const summary = !files.length ? noneLabel : files.length > maxNames ? countLabel(files.length) : null;
    const text = children ?? (multiple ? "Choose files" : "Choose file");

    return (
        <div {...rest} className={cx("beyFileBtn", !showPicked && "beyFileBtn--solo", invalid && "beyFileBtn--invalid", className)}>
            {hasTrigger ? (
                <Button
                    ref={trigger}
                    id={field.id}
                    className="beyFileBtn__trigger"
                    tone={tone}
                    size={size}
                    shape={shape}
                    icon={icon}
                    status={status}
                    disabled={disabled}
                    aria-labelledby={field.labelId ? `${field.labelId} ${textId}` : undefined}
                    aria-describedby={cx(pickedId, field.describedBy)}
                    aria-invalid={invalid || undefined}
                    onClick={() => input.current?.click()}
                >
                    <span id={textId}>{text}</span>
                </Button>
            ) : (
                <span id={textId} className={cx("beyFileBtn__text", disabled && "deactive")}>{text}</span>
            )}
            <input
                ref={setInput}
                id={hasTrigger ? inputId : (field.id ?? inputId)}
                type="file"
                // Submits and validates with the form. The button is the control, onInvalid hands it the error.
                // Without a button the input is the control: focusable, named and described.
                className={cx("beyFileBtn__input", !hasTrigger && "beyFileBtn__input--focusable")}
                tabIndex={hasTrigger ? -1 : undefined}
                aria-labelledby={hasTrigger ? textId : cx(field.labelId, textId)}
                aria-describedby={hasTrigger ? undefined : cx(pickedId, field.describedBy)}
                aria-invalid={(!hasTrigger && invalid) || undefined}
                aria-busy={(!hasTrigger && busy) || undefined}
                data-own-message=""
                onClick={(event) => {
                    if (busy) event.preventDefault();
                }}
                accept={accept}
                multiple={multiple}
                name={name}
                required={field.required}
                capture={capture}
                disabled={disabled}
                onChange={onPicked}
                onInvalid={(event) => {
                    event.preventDefault();
                    setMissing(true);
                    if (!firstInvalid(event.currentTarget)) return;
                    focusTarget();
                    announce(missingLabel, "assertive", event.currentTarget);
                }}
            />
            {showPicked ? (
                <div className="beyFileBtn__picked">
                    <div id={pickedId} key={pick} className={cx("beyFileBtn__names", pick > 0 && "beyFileBtn__names--fresh", disabled && "deactive")}>
                        {summary !== null ? (
                            <span className={files.length ? undefined : "beyFileBtn__none"}>{summary}</span>
                        ) : (
                            <ul className="beyFileBtn__list">
                                {files.map((file, i) => (
                                    <li key={`${i}${file.name}`}>
                                        <TruncateMiddle text={file.name} />
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                    {files.length > 0 && (
                        <Button
                            className="beyFileBtn__clear"
                            tone="ghost"
                            shape="square"
                            size="sm"
                            icon={<CloseGlyph />}
                            label={clearLabel}
                            disabled={disabled}
                            onClick={clear}
                        />
                    )}
                </div>
            ) : (
                // Only the control's description, never read as text of its own.
                <span id={pickedId} hidden>{summary ?? files.map((file) => file.name).join(", ")}</span>
            )}
        </div>
    );
}
