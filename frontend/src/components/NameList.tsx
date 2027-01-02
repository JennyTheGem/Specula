import { useEffect, useLayoutEffect, useMemo, type RefObject } from "react";
import { useTranslation } from "react-i18next";

import { nameId } from "../nameHints";
import AnchoredPanel from "./beyond/primitives/anchoredPanel";
import "./beyond/primitives/combobox/combobox.css";
import { announce } from "./beyond/state/announce";

/** As in BeyondUI's combobox: a word is announced once, at its end. */
const PAUSE = 600;

type Props = {
  id: string;
  input: RefObject<HTMLInputElement | null>;
  /** What is typed: new text is announced again. */
  text: string;
  /** How much of each name is typed already. */
  typed: number;
  /** Empty while it is closed. */
  names: string[];
  active?: string;
  /** Reached by typing or a key, not by the pointer. */
  keyed: boolean;
  hover: (name: string) => void;
  take: (name: string) => void;
  close: () => void;
};

/** The list of a combobox for one word of the text. The focus stays in the field. */
export default function NameList({ id, input, text, typed, names, active, keyed, hover, take, close }: Props) {
  const { t } = useTranslation();
  const count = names.length;
  const box = useMemo(() => ({ get current() { return input.current?.closest<HTMLElement>(".beyInput") ?? null; } }), [input]);

  useEffect(() => {
    if (!count) return;
    const timer = setTimeout(() => announce(t("console.names", { count }), "polite", input.current), PAUSE);
    return () => clearTimeout(timer);
  }, [text, count, t, input]);

  useLayoutEffect(() => {
    if (active && keyed) document.getElementById(nameId(id, active))?.scrollIntoView?.({ block: "nearest" });
  }, [id, active, keyed]);

  return (
    <AnchoredPanel
      open={count > 0}
      onOpenChange={(open) => open || close()}
      anchor={box}
      side="top"
      width="auto"
      id={id}
      role="listbox"
      aria-label={t("console.nameList")}
      tabIndex={-1}
      className="nameList"
      // A press here leaves the focus, and the keyboard of a phone, with the field.
      onMouseDown={(event) => event.preventDefault()}
    >
      {names.map((name) => (
        <div
          key={name}
          id={nameId(id, name)}
          role="option"
          aria-selected={name === active}
          className={`beyCombobox__option${name === active ? ` beyCombobox__option--active${keyed ? " beyCombobox__option--keyed" : ""}` : ""}`}
          onPointerMove={() => hover(name)}
          onClick={() => take(name)}
        >
          <span className="beyCombobox__check" />
          <span className="beyCombobox__label">
            <span className="beyCombobox__match">{name.slice(0, typed)}</span>
            {name.slice(typed)}
          </span>
        </div>
      ))}
    </AnchoredPanel>
  );
}
