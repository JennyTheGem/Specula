"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from "react";
import { flushSync } from "react-dom";

import { activeElement } from "../../dom";
import { EyeGlyph, EyeOffGlyph, Glyph } from "../../icon/statusGlyphs";
import { announce } from "../../state/announce";
import Button from "../button/Button";
import Input, { type InputProps } from "../input/Input";
import { cx, useMergedRef, useFormReset } from "../../utils";
import { scorePassword, type PasswordStrength } from "./score";
import "./passwordInput.css";

export type PasswordInputProps = Omit<InputProps, "type" | "end"> & {
    /** Name of the reveal button. It is a toggle, so the name stays and aria-pressed says whether the text shows. */
    showLabel?: string;
    /** A four step meter under the field. true uses the built-in `scorePassword`, a function scores the value itself, from 0 (empty) to 4. */
    strength?: boolean | ((value: string) => PasswordStrength);
    /** Words for levels 1 to 4. */
    strengthLabels?: readonly [string, string, string, string];
    /** Read before the level word: "Password strength: Weak". */
    strengthName?: string;
    /** Shown in the field and announced while Caps Lock is on and the field has focus. "" turns the warning off. */
    capsLockLabel?: string;
    /** Goes on the outer box, around the input and the meter. */
    className?: string;
    style?: CSSProperties;
};

const keepFocus = (event: MouseEvent) => event.preventDefault();
const CAPS_LOCK = "M12 8.41L16.59 13L18 11.59l-6-6l-6 6L7.41 13zM6 18h12v-2H6z";

export default function PasswordInput({
    showLabel = "Show password",
    strength,
    strengthLabels = ["Weak", "Fair", "Good", "Strong"],
    strengthName = "Password strength",
    capsLockLabel = "Caps Lock is on",
    className,
    style,
    ref,
    disabled,
    onChange,
    autoComplete,
    onKeyDown,
    onKeyUp,
    onBlur,
    "aria-describedby": describedBy,
    ...rest
}: PasswordInputProps) {
    const [shown, setShown] = useState(false);
    const own = useRef<HTMLInputElement>(null);
    const setOwn = useMergedRef(own, ref);
    const caret = useRef<[number | null, number | null] | null>(null);
    const controlled = rest.value !== undefined;
    const [typed, setTyped] = useState(() => String(rest.defaultValue ?? ""));
    const value = controlled ? String(rest.value) : typed;
    // The meter follows a form.reset(), which fires no input event.
    useFormReset(own, () => {
        if (!controlled) setTyped(String(rest.defaultValue ?? ""));
    });

    const scorer = strength === true ? scorePassword : strength || undefined;
    const score = scorer ? scorer(value) : 0;
    const word = score ? strengthLabels[score - 1] : "";
    const wordId = useId();

    // Only a key event knows the Caps Lock state, so it shows from the first key typed with it on.
    const [caps, setCaps] = useState(false);
    const readCaps = (event: KeyboardEvent<HTMLInputElement>) => {
        const on = Boolean(capsLockLabel) && event.getModifierState("CapsLock");
        if (on && !caps) announce(capsLockLabel, "polite", event.currentTarget);
        setCaps(on);
    };

    const toggle = (next: boolean) => {
        const input = own.current;
        caret.current = input && activeElement(input) === input ? [input.selectionStart, input.selectionEnd] : null;
        setShown(next);
    };

    // Switching the type moves the caret to an end in some browsers.
    useLayoutEffect(() => {
        const range = caret.current;
        caret.current = null;
        if (range) own.current?.setSelectionRange(range[0], range[1]);
    }, [shown]);

    // Hidden again before the form sends, so a password manager sees a password field.
    useEffect(() => {
        const form = own.current?.form;
        if (!shown || !form) return;
        const hide = () => flushSync(() => setShown(false));
        form.addEventListener("submit", hide);
        return () => form.removeEventListener("submit", hide);
    }, [shown]);

    // Only a change of level is announced, never every key.
    const heard = useRef(score);
    useEffect(() => {
        if (score === heard.current) return;
        heard.current = score;
        if (word) announce(`${strengthName}: ${word}`, "polite", own.current);
    }, [score, word, strengthName]);

    return (
        <div className={cx("beyPassword", className)} style={style}>
            <Input
                {...rest}
                ref={setOwn}
                type={shown ? "text" : "password"}
                disabled={disabled}
                autoComplete={autoComplete ?? (scorer ? "new-password" : "current-password")}
                // Shown as text, the value must not reach a spell checker or get corrected.
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                aria-describedby={cx(describedBy, word && wordId) || undefined}
                onChange={controlled ? onChange : (event) => {
                    setTyped(event.target.value);
                    onChange?.(event);
                }}
                onKeyDown={(event) => {
                    readCaps(event);
                    onKeyDown?.(event);
                }}
                onKeyUp={(event) => {
                    readCaps(event);
                    onKeyUp?.(event);
                }}
                onBlur={(event) => {
                    setCaps(false);
                    onBlur?.(event);
                }}
                end={<>
                    {caps && capsLockLabel && (
                        <span className="beyPassword__caps">
                            <Glyph path={CAPS_LOCK} />
                            <span className="beyPassword__capsText">{capsLockLabel}</span>
                        </span>
                    )}
                    <Button
                        className="beyPassword__toggle"
                        tone="ghost"
                        size="sm"
                        shape="square"
                        label={showLabel}
                        pressed={shown}
                        onPressedChange={toggle}
                        disabled={disabled}
                        icon={shown ? <EyeOffGlyph /> : <EyeGlyph />}
                        // A pointer press leaves focus and the caret in the field.
                        onMouseDown={keepFocus}
                    />
                </>}
            />
            {scorer && (
                <div className="beyPassword__strength" data-level={score}>
                    <span className="beyPassword__bars" aria-hidden="true">
                        {[1, 2, 3, 4].map((level) => (
                            <span key={level} className="beyPassword__bar" data-on={level <= score || undefined} />
                        ))}
                    </span>
                    <span id={wordId} className="beyPassword__word">
                        {word && <span className="sr-only">{`${strengthName}:`}</span>}
                        {word && ` ${word}`}
                    </span>
                </div>
            )}
        </div>
    );
}
