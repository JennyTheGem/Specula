import { useTranslation } from "react-i18next";

import DrawnIcon from "./beyond/icons/DrawnIcon";
import { search } from "./beyond/icons/plain";
import Input from "./beyond/primitives/input";

/** Beside the title of a pane: only its icon until it is used. list: the title. */
export default function PaneSearch({ list, value, maxLength = 40, onChange }: { list: string; value: string; maxLength?: number; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    <Input
      className="paneSearch"
      data-filled={value !== "" || undefined}
      label={t("players.search", { list })}
      placeholder={t("players.searchHint")}
      icon={<DrawnIcon icon={search} play="off" size="1em" />}
      clearable
      clearLabel={t("players.searchClear")}
      value={value}
      maxLength={maxLength}
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      enterKeyHint="search"
      onChange={(e) => onChange(e.target.value)}
      // With text in it, Escape empties it first.
      onKeyDown={(e) => e.key === "Escape" && value === "" && e.currentTarget.blur()}
    />
  );
}
