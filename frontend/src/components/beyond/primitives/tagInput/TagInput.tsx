"use client";

import { useEffect, useId, useRef, useState, type ClipboardEvent, type ComponentProps, type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent, type Ref } from "react";

import { AlertGlyph } from "../../icon/statusGlyphs";
import { nextRow } from "../../keys/listKeys";
import { announce } from "../../state/announce";
import { useDisabled } from "../../state/disabled";
import AnchoredPanel from "../anchoredPanel/AnchoredPanel";
import { Chip, ChipList } from "../combobox/Chip";
import { filterOptions, matchRange } from "../combobox/match";
import { useFieldControl } from "../field/fieldContext";
import { useUndoToast } from "../toast/useUndoToast";
import { cx, composing, moveItem, useMergedRef, useFormReset, useStableHandler, isDev } from "../../utils";
import "../input/input.css";
import "../field/field.css";
import { addTags, same, splitTags, type Note } from "./tags";
import { BeforeCommit, useChipMoves } from "./useChipMoves";
import "./tagInput.css";

export type TagInputProps = {
    /** Controlled tags. Leave out to let the field hold them. */
    value?: string[];
    /** The tags it starts with, and the ones a form reset puts back. */
    defaultValue?: string[];
    /** The new tags after an add, a remove or a move. */
    onChange?: (tags: string[]) => void;
    /** Names the field when no Field or <label> does. Ignored inside a Field. */
    label?: string;
    /** Submits each tag with a form, one entry per tag under this name. */
    name?: string;
    /** Keys that turn the typed text into a tag. Single characters also split typed and pasted text. */
    separators?: string[];
    /** The most tags it takes. Past it, the text stays and says why. */
    max?: number;
    /** Return false, or a reason to show, to turn a tag away. */
    validate?: (tag: string, tags: string[]) => boolean | string;
    /** Offered in a list while typing, those that start with the text first. Tags already added are left out. */
    suggestions?: string[];
    /** Off: only a suggestion can be added, and Enter picks the first match. */
    allowCustom?: boolean;
    /** The list's row when no suggestion matches, with allowCustom off. */
    noMatchesLabel?: string;
    /** Announced when typing pauses, with how many suggestions match. */
    resultsLabel?: (count: number) => string;
    /** Drag a chip to another place, or move the focused one with Alt+Arrow. A finger lifts it with a long press. Turn it off when
     *  the order is not the user's to choose. */
    reorderable?: boolean;
    /** A removed tag shows a toast with Undo, which puts it back in its place. Needs a ToastHost, as BeyondProvider has. */
    undo?: boolean;
    /** The button in the Undo toast. The toast's own text is removedLabel. */
    undoLabel?: string;
    /** Announced after a drag or Alt+Arrow moves a chip. */
    movedLabel?: (tag: string, position: number, count: number) => string;
    /** Marks the tags as failing validation. Inside a Field, its `error` does this. */
    invalid?: boolean;
    /** Dimmed, out of the tab order, and the tags do not submit. */
    disabled?: boolean;
    /** The tags show and submit, nothing adds or removes them. */
    readOnly?: boolean;
    /** Blocks form submit while there are no tags. A required Field sets it for you. */
    required?: boolean;
    /** Shown while there are no tags. */
    placeholder?: string;
    /** Each remove button's name. */
    removeLabel?: (tag: string) => string;
    /** Announced after an add. */
    addedLabel?: (tags: string[]) => string;
    /** Announced after a remove, and the text of its Undo toast. */
    removedLabel?: (tag: string) => string;
    /** Shown and announced when the typed tag is already there. */
    duplicateLabel?: (tag: string) => string;
    /** Shown when validate returns false. */
    invalidTagLabel?: (tag: string) => string;
    /** Shown when an add would pass max. */
    maxLabel?: (max: number) => string;
    /** Read after the field's name: how many tags it holds. */
    countLabel?: (count: number, max?: number) => string;
    /** Goes on the wrapper, so width and layout classes size the whole control. */
    className?: string;
    style?: CSSProperties;
    /** The text <input>. */
    ref?: Ref<HTMLInputElement>;
    // The rest reaches the text <input>.
} & Omit<ComponentProps<"input">, "ref" | "className" | "style" | "value" | "defaultValue" | "onChange" | "type" | "size">;

// Long enough that typing a word announces once, at the end.
const ANNOUNCE_PAUSE_MS = 600;
const contentOf = (tags: string[]) => [...tags].sort().join("\n");

function Match({ text, query }: { text: string; query: string }) {
    const r = matchRange(text, query);
    if (!r) return text;
    return <>{text.slice(0, r[0])}<span className="beyCombobox__match">{text.slice(r[0], r[1])}</span>{text.slice(r[1])}</>;
}

/** A text field that turns what is typed into removable tags. The chips are one Tab stop, with arrow keys between them. */
export default function TagInput({
    value,
    defaultValue,
    onChange,
    label,
    name,
    separators = ["Enter", ","],
    max,
    validate,
    suggestions,
    allowCustom = true,
    noMatchesLabel = "No matches",
    resultsLabel = (count) => (count === 1 ? "1 suggestion" : `${count} suggestions`),
    reorderable = true,
    undo = false,
    undoLabel = "Undo",
    movedLabel = (tag, position, count) => `${tag} moved to ${position} of ${count}`,
    invalid: invalidProp,
    disabled: disabledProp = false,
    readOnly = false,
    required: requiredProp,
    placeholder,
    removeLabel = (tag) => `Remove ${tag}`,
    addedLabel = (tags) => (tags.length === 1 ? `${tags[0]} added` : `${tags.length} tags added`),
    removedLabel = (tag) => `${tag} removed`,
    duplicateLabel = (tag) => `${tag} is already added`,
    invalidTagLabel = (tag) => `${tag} is not a valid tag`,
    maxLabel = (m) => `Up to ${m} ${m === 1 ? "tag" : "tags"}`,
    countLabel = (count, m) => (count === 0 ? "No tags" : m !== undefined ? `${count} of ${m} tags` : count === 1 ? "1 tag" : `${count} tags`),
    className,
    style,
    id: idProp,
    "aria-describedby": describedByProp,
    ref,
    onKeyDown,
    onPaste,
    ...rest
}: TagInputProps) {
    const disabled = useDisabled(disabledProp);
    const field = useFieldControl({ id: idProp, invalid: invalidProp, required: requiredProp, "aria-describedby": describedByProp });
    const [held, setHeld] = useState<string[]>(() => defaultValue ?? []);
    const tags = value ?? held;
    const [text, setText] = useState("");
    const [note, setNote] = useState<Note | null>(null);
    // The chip in the tab order, by tag.
    const [current, setCurrent] = useState<string | null>(null);
    const input = useRef<HTMLInputElement>(null);
    const setInput = useMergedRef(input, ref);
    const root = useRef<HTMLDivElement>(null);
    const buttons = useRef(new Map<string, HTMLButtonElement>());
    const auto = useId();
    const countId = `${auto}count`;
    const noteId = `${auto}note`;
    const editable = !disabled && !readOnly;
    const chars = separators.filter((s) => s.length === 1);
    const invalid = field.invalid || note?.tone === "error";
    const tabStop = current !== null && tags.includes(current) ? current : tags[tags.length - 1];

    // Suggestions: a listbox under the box, the text field keeps focus and points into it.
    const box = useRef<HTMLDivElement>(null);
    const listId = `${auto}list`;
    const [listOpen, setListOpen] = useState(false);
    const [active, setActive] = useState<string | null>(null);
    const offered = suggestions
        ? filterOptions(suggestions.filter((s) => !tags.some((t) => same(t, s))).map((label) => ({ label })), text).map((o) => o.label)
        : [];
    const showList = editable && listOpen && suggestions !== undefined && (offered.length > 0 || !allowCustom);
    let activeIndex = active === null ? -1 : offered.indexOf(active);
    // Only suggestions count, so Enter takes the first match.
    if (activeIndex < 0 && !allowCustom && text.trim() && offered.length) activeIndex = 0;
    const optionId = (v: string) => `${auto}s${[...v].map((c) => c.codePointAt(0)!.toString(36)).join(".")}`;
    const activeId = showList && activeIndex >= 0 ? optionId(offered[activeIndex]) : undefined;
    const closeList = () => {
        setListOpen(false);
        setActive(null);
    };
    // Turned off while open: it stays closed when turned back on.
    if (!editable && listOpen) closeList();

    const typing = showList && text.trim() !== "";
    // A string, so an inline label function does not restart the pause on every render.
    const results = offered.length ? resultsLabel(offered.length) : noMatchesLabel;
    useEffect(() => {
        if (!typing) return;
        const timer = window.setTimeout(() => announce(results, "polite", root.current), ANNOUNCE_PAUSE_MS);
        return () => window.clearTimeout(timer);
    }, [typing, text, results]);

    const named =
        field.labelId !== undefined || field.id !== undefined || label !== undefined || rest["aria-label"] !== undefined || rest["aria-labelledby"] !== undefined;
    useEffect(() => {
        if (isDev && !named) console.warn("[TagInput] has no label, so it is announced as an unnamed text field.");
    }, [named]);

    // form.reset() puts the tags it started with back.
    const initial = useRef(defaultValue ?? []);
    useFormReset(input, () => {
        setHeld(initial.current);
        setText("");
        setNote(null);
    });

    const { show: showUndo, hide: hideUndo } = useUndoToast(undo && editable, root);
    // The tags as the field last left them, in any order. Others came from outside, maybe another record: no Undo adds to those.
    const left = useRef<string | null>(null);
    const content = contentOf(tags);
    useEffect(() => {
        if (left.current === null || left.current === content) return;
        left.current = null;
        hideUndo();
    }, [content, hideUndo]);

    const update = (next: string[]) => {
        left.current = contentOf(next);
        if (value === undefined) setHeld(next);
        onChange?.(next);
    };

    // Turns parts into tags. What is turned away goes back in the field, then `keep`.
    const commit = (parts: string[], keep = "") => {
        if (!editable) return;
        // A typed suggestion takes the suggestion's spelling.
        const named = suggestions ? parts.map((p) => suggestions.find((s) => same(s, p.trim())) ?? p) : parts;
        const check = allowCustom || !suggestions
            ? validate
            : (tag: string, list: string[]) => suggestions.some((s) => s === tag) && (validate ? validate(tag, list) : true);
        const result = addTags(tags, named, { max, validate: check, labels: { duplicate: duplicateLabel, invalid: invalidTagLabel, max: maxLabel } });
        if (result.added.length) update(result.next);
        setText((keep ? [...result.left, keep] : result.left).join(chars[0] ? `${chars[0]} ` : " "));
        setNote(result.note);
        closeList();
        const added = result.added.length ? addedLabel(result.added) : "";
        const said = added && result.note ? `${added}. ${result.note.text}` : added || result.note?.text;
        if (said) announce(said, result.note?.tone === "error" ? "assertive" : "polite", root.current);
    };

    // Reads the tags as they are by then: others added or removed since stay that way.
    const putBack = useStableHandler((tag: string, at: number) => {
        if (!editable || tags.some((t) => same(t, tag))) return;
        // Full again: it waits in the text field, as a typed one too many does.
        if (max !== undefined && tags.length >= max) return commit([tag], text);
        update([...tags.slice(0, at), tag, ...tags.slice(at)]);
        announce(addedLabel([tag]), "polite", root.current);
    });

    const remove = (tag: string, focusTo: string | null) => {
        if (!editable || !tags.includes(tag)) return;
        // Before the chip leaves, so focus never drops to the page.
        (focusTo === null ? input.current : buttons.current.get(focusTo))?.focus();
        setNote(null);
        update(tags.filter((t) => t !== tag));
        const at = tags.indexOf(tag);
        // The toast is announced itself.
        if (undo) showUndo(removedLabel(tag), undoLabel, () => putBack(tag, at));
        else announce(removedLabel(tag), "polite", root.current);
    };

    // Backspace leans back, Delete and a press lean forward, and past the end is the text field.
    const removeAt = (i: number, back: boolean) => {
        const after = tags.filter((_, j) => j !== i);
        const to = back ? after[i - 1] ?? after[0] : after[i];
        remove(tags[i], to ?? null);
    };

    const handleInputKey = (event: KeyboardEvent<HTMLInputElement>) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || composing(event) || !editable) return;
        const el = event.currentTarget;
        const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
        const rtl = root.current ? getComputedStyle(root.current).direction === "rtl" : false;
        if (suggestions && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            setListOpen(true);
            const at = nextRow(offered.map((label) => ({ label })), activeIndex, event.key);
            if (offered[at] !== undefined) setActive(offered[at]);
            return;
        }
        if (showList && event.key === "Escape") {
            // The list's alone: a dialog around the field stays open.
            event.preventDefault();
            event.stopPropagation();
            closeList();
            return;
        }
        if (showList && activeIndex >= 0 && event.key === "Enter") {
            event.preventDefault();
            commit([offered[activeIndex]]);
            return;
        }
        if (separators.includes(event.key)) {
            // An empty Enter is the form's, so it still submits.
            if (event.key === "Enter" && !text.trim()) return;
            event.preventDefault();
            commit([text]);
            return;
        }
        const toChips = (event.key === "Backspace" && text === "") || (event.key === (rtl ? "ArrowRight" : "ArrowLeft") && atStart);
        if (toChips && tags.length) {
            event.preventDefault();
            buttons.current.get(tags[tags.length - 1])?.focus();
        }
    };

    const moveTo = (from: number, to: number) => {
        update(moveItem(tags, from, to));
        announce(movedLabel(tags[from], to + 1, tags.length), "polite", root.current);
    };
    const canMove = editable && reorderable && tags.length > 1;
    const moves = useChipMoves({ boxRef: box, inputRef: input, tags, on: canMove, onLift: closeList, onMove: moveTo });

    const handleChipKey = (event: KeyboardEvent<HTMLDivElement>) => {
        const tag = (event.target as HTMLElement).dataset?.beyChip;
        const i = tag === undefined ? -1 : tags.indexOf(tag);
        if (i < 0 || !editable) return;
        const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
        const [back, forward] = rtl ? ["ArrowRight", "ArrowLeft"] : ["ArrowLeft", "ArrowRight"];
        const focusAt = (j: number) => (j >= tags.length ? input.current : buttons.current.get(tags[Math.max(0, j)]))?.focus();
        if (reorderable && event.altKey && (event.key === back || event.key === forward)) {
            const j = event.key === back ? i - 1 : i + 1;
            event.preventDefault();
            if (j >= 0 && j < tags.length) moveTo(i, j);
            return;
        }
        if (event.key === back) focusAt(i - 1);
        else if (event.key === forward) focusAt(i + 1);
        else if (event.key === "Home") focusAt(0);
        else if (event.key === "End") focusAt(tags.length - 1);
        else if (event.key === "Backspace" || event.key === "Delete") removeAt(i, event.key === "Backspace");
        else return;
        event.preventDefault();
    };

    const handleChange = (raw: string) => {
        setNote(null);
        setListOpen(true);
        setActive(null);
        // Some phone keyboards send no key for a comma, so a separator in the text splits it too.
        const parts = chars.length ? splitTags(raw, chars) : [raw];
        if (parts.length > 1) commit(parts.slice(0, -1), parts[parts.length - 1]);
        else setText(raw);
    };

    const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
        onPaste?.(event);
        if (event.defaultPrevented || !editable) return;
        const pasted = event.clipboardData.getData("text");
        const parts = splitTags(pasted, chars);
        if (parts.length < 2) return;
        event.preventDefault();
        const el = event.currentTarget;
        const start = el.selectionStart ?? text.length;
        const end = el.selectionEnd ?? text.length;
        commit(splitTags(text.slice(0, start) + pasted + text.slice(end), chars));
    };

    // Text left in the field when focus moves on becomes a tag, so it is not lost on submit.
    const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
        if (root.current?.contains(event.relatedTarget as Node | null)) return;
        closeList();
        if (text.trim()) commit([text]);
    };

    const handleFocus = (event: FocusEvent<HTMLDivElement>) => {
        const tag = (event.target as HTMLElement).dataset?.beyChip;
        if (tag !== undefined && tag !== current) setCurrent(tag);
    };

    // A press on the box between chips lands in the text field.
    const handleBoxDown = (event: MouseEvent<HTMLDivElement>) => {
        const target = event.target as HTMLElement;
        if (disabled || target.closest("button, input")) return;
        event.preventDefault();
        input.current?.focus();
    };

    return (
        <div ref={root} className={cx("beyTagInput", className)} style={style} onBlur={handleBlur}>
            <div
                ref={box}
                role="group"
                aria-labelledby={field.labelId}
                aria-label={field.labelId ? undefined : label}
                className={cx("beyInput", "beyTagInput__box", invalid && "beyInput--invalid", readOnly && "beyInput--readonly", disabled && "deactive")}
                onMouseDown={handleBoxDown}
                onKeyDown={handleChipKey}
                onFocus={handleFocus}
                data-reorderable={canMove || undefined}
                {...moves.boxProps}
            >
                <BeforeCommit run={moves.beforeCommit} />
                {tags.length > 0 && (
                    <ChipList>
                        {tags.map((tag, i) => (
                            <Chip
                                key={tag}
                                value={tag}
                                label={tag}
                                removable={!readOnly}
                                disabled={disabled}
                                tabStop={editable && tag === tabStop}
                                removeLabel={removeLabel(tag)}
                                buttonRef={(el) => {
                                    if (el) buttons.current.set(tag, el);
                                    else buttons.current.delete(tag);
                                }}
                                ref={moves.chipRef(tag)}
                                glide={false}
                                // A keyboard press moves on to the next chip, a pointer press back to typing.
                                onRemove={(event) => (event.detail === 0 ? removeAt(i, false) : remove(tag, null))}
                            />
                        ))}
                    </ChipList>
                )}
                <input
                    aria-label={field.labelId ? undefined : label}
                    autoComplete="off"
                    {...rest}
                    ref={setInput}
                    type="text"
                    id={field.id}
                    value={text}
                    placeholder={tags.length ? undefined : placeholder}
                    onChange={(event) => handleChange(event.target.value)}
                    onKeyDown={handleInputKey}
                    onPaste={handlePaste}
                    // Native required checks the text field, so it only asks while there are no tags.
                    required={field.required && tags.length === 0}
                    aria-required={field.required || undefined}
                    aria-describedby={cx(note && noteId, field.describedBy, countId)}
                    aria-invalid={invalid || undefined}
                    {...(suggestions && {
                        role: "combobox",
                        "aria-autocomplete": "list" as const,
                        "aria-expanded": showList,
                        "aria-controls": showList ? listId : undefined,
                        "aria-activedescendant": activeId,
                    })}
                    disabled={disabled}
                    readOnly={readOnly}
                    className="beyInput__control beyTagInput__control"
                />
                <span id={countId} className="sr-only">{countLabel(tags.length, max)}</span>
                {name && tags.map((tag) => <input key={tag} type="hidden" name={name} value={tag} disabled={disabled} />)}
            </div>
            {note && (
                <p id={noteId} className={note.tone === "error" ? "beyField__error" : "beyField__hint"}>
                    {note.tone === "error" && <AlertGlyph />}
                    <span>{note.text}</span>
                </p>
            )}
            {suggestions && (
                <AnchoredPanel
                    open={showList}
                    onOpenChange={(next) => !next && closeList()}
                    anchor={box}
                    id={listId}
                    role="listbox"
                    aria-labelledby={field.labelId}
                    aria-label={field.labelId ? undefined : label ?? rest["aria-label"]}
                    tabIndex={-1}
                    // A press in the list keeps focus in the text field.
                    onMouseDown={(event) => event.preventDefault()}
                >
                    {offered.length ? offered.map((option, i) => (
                        <div
                            key={option}
                            id={optionId(option)}
                            role="option"
                            aria-selected={i === activeIndex}
                            className={cx("beyCombobox__option", i === activeIndex && "beyCombobox__option--active beyCombobox__option--keyed")}
                            onPointerMove={() => option !== active && setActive(option)}
                            onClick={() => commit([option])}
                        >
                            <span className="beyCombobox__label"><Match text={option} query={text} /></span>
                        </div>
                    )) : (
                        <div role="option" aria-selected={false} aria-disabled="true" className="beyCombobox__option beyCombobox__option--empty">
                            {noMatchesLabel}
                        </div>
                    )}
                </AnchoredPanel>
            )}
        </div>
    );
}
