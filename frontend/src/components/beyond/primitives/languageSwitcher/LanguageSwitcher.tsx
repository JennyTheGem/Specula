"use client";

import { useRef, useId, useState, type HTMLAttributes, type ReactNode, type Ref } from "react";

import { renderIcon } from "../../icon/renderIcon";
import { GlobeGlyph } from "../../icon/statusGlyphs";
import { useStatus, type Status } from "../../state/status";
import { cx, useMergedRef } from "../../utils";
import Badge from "../badge/Badge";
import Button from "../button/Button";
import ButtonGroup from "../button/ButtonGroup";
import { SWITCHER_LOOK } from "../button/groupContext";
import Select from "../select/Select";
import "./languageSwitcher.css";

export type Language = {
    /** A BCP 47 tag like "de" or "pt-BR", set as the lang of its name. */
    code: string;
    /** The language's name in itself, like "Deutsch" for German. */
    name: string;
    /** The name's direction. Left out, the browser reads it from the first letters, so Arabic or Hebrew runs right to left. */
    dir?: "ltr" | "rtl";
    /** Its name in the page's language, under the name in the list. */
    hint?: string;
    /** A short tag after the name, like "Beta" or "80%". Text becomes a Badge. Read as a description, never as part of the name. */
    badge?: ReactNode;
};

export type LanguageSwitcherProps = {
    /** Each with code, name, and an optional hint. */
    languages: Language[];
    /** The current language's code. The control only changes when this does. */
    value: string;
    /** Returning a promise, like loading the new strings, shows loading until it settles. */
    onValueChange: (code: string) => void | Promise<unknown>;
    /** menu opens a list from a compact trigger, segmented shows every language as a button. Segmented suits two or three. */
    variant?: "menu" | "segmented";
    /** What the trigger or segments show: the short code, or the name. */
    show?: "code" | "name";
    /** Names the control and the list. */
    label?: string;
    /** The menu trigger's icon: an `iconify:` name or any node. A globe by default, null for none. */
    icon?: ReactNode;
    /** Externally driven status. An async onValueChange drives this on its own. */
    status?: Status;
    /** Announced when an async change settles. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when a change fails. */
    errorLabel?: string;
    /** Cannot be opened or switched. */
    disabled?: boolean;
    className?: string;
    ref?: Ref<HTMLElement>;
    // The rest reaches the trigger button, or the segmented group's div.
} & Omit<HTMLAttributes<HTMLElement>, "children" | "onClick" | "onChange" | "defaultValue" | "role">;

// "pt-BR" shows as PT-BR, "de" as DE.
const short = (code: string) => code.toUpperCase();
const badgeOf = (b: ReactNode) => (b == null || typeof b === "boolean" || b === "" ? null : typeof b === "string" || typeof b === "number" ? <Badge size="sm">{b}</Badge> : b);

export default function LanguageSwitcher({
    languages,
    value,
    onValueChange,
    variant = "menu",
    show = "code",
    label = "Language",
    icon,
    status: statusProp,
    successLabel = "Language changed",
    errorLabel = "Could not change the language",
    disabled = false,
    className,
    ref,
    ...rest
}: LanguageSwitcherProps) {
    const current = languages.find((l) => l.code === value);
    // The name holds the visible text, so a voice command for "DE" still finds it.
    const named = (l: Language) => (show === "code" ? `${l.name} (${short(l.code)})` : l.name);

    if (variant === "segmented") {
        return (
            <Segmented
                {...rest}
                languages={languages}
                value={value}
                onValueChange={onValueChange}
                show={show}
                label={label}
                named={named}
                status={statusProp}
                successLabel={successLabel}
                errorLabel={errorLabel}
                disabled={disabled}
                className={className}
                ref={ref as Ref<HTMLDivElement>}
            />
        );
    }

    return (
        <Select
            {...rest}
            ref={ref as Ref<HTMLButtonElement>}
            className={cx("beyLanguageSwitcher", className)}
            label={label}
            aria-label={current ? `${label}, ${named(current)}` : label}
            options={languages.map((l) => ({ value: l.code, label: l.name, lang: l.code, dir: l.dir ?? "auto", hint: l.hint, meta: badgeOf(l.badge) }))}
            value={value}
            onValueChange={onValueChange}
            renderValue={(o) => (
                <span className="beyLanguageSwitcher__value">
                    {icon === undefined ? <GlobeGlyph /> : icon !== null && <span className="beyLanguageSwitcher__icon" aria-hidden="true">{renderIcon(icon)}</span>}
                    {show === "code" ? <span lang={o.value}>{short(o.value)}</span> : <span lang={o.value} dir={o.dir}>{o.label}</span>}
                </span>
            )}
            status={statusProp}
            successLabel={successLabel}
            errorLabel={errorLabel}
            disabled={disabled}
        />
    );
}

type SegmentedProps = Required<Pick<LanguageSwitcherProps, "languages" | "value" | "onValueChange" | "show" | "label" | "successLabel" | "errorLabel" | "disabled">> & {
    named: (l: Language) => string;
    status?: Status;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<LanguageSwitcherProps, "variant" | "ref">;

// A segment stays unchecked while its change runs, so a failed load never looks applied.
function Segmented({ languages, value, onValueChange, show, label, named, status: statusProp, successLabel, errorLabel, disabled, className, ref, ...rest }: SegmentedProps) {
    const root = useRef<HTMLDivElement>(null);
    const setRoot = useMergedRef(root, ref);
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel }, root);
    const [pending, setPending] = useState<string>();
    const busy = status === "loading";
    // A change in flight paints the segment it goes to, an external status the current one.
    const target = statusProp ? value : pending;
    const badgeId = useId();

    return (
        <ButtonGroup
            {...rest}
            ref={setRoot}
            type="switcher"
            {...SWITCHER_LOOK}
            label={label}
            disabled={disabled}
            className={cx("beyLanguageSwitcher", "beyLanguageSwitcher--segmented", className)}
            value={value}
            onValueChange={(code) => {
                if (busy || code === value) return;
                setPending(code);
                observe(onValueChange(code));
            }}
        >
            {languages.map((l, i) => {
                const badge = badgeOf(l.badge);
                const id = badge == null ? undefined : `${badgeId}${i}`;
                return (
                    <Button
                        key={l.code}
                        value={l.code}
                        lang={l.code}
                        // With a badge the label keeps it out of the name; it is read as the description.
                        aria-label={show === "code" ? named(l) : id && l.name}
                        aria-describedby={id}
                        status={l.code === target && status !== "idle" ? status : undefined}
                        tooltip={false}
                    >
                        {show === "code" ? short(l.code) : <span dir={l.dir ?? "auto"}>{l.name}</span>}
                        {id && <span id={id} className="beyLanguageSwitcher__badge">{badge}</span>}
                    </Button>
                );
            })}
        </ButtonGroup>
    );
}
