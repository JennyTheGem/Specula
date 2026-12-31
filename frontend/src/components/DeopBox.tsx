import { useState } from "react";
import { useTranslation } from "react-i18next";

import { namesOf, operatorOn } from "../operators";
import { useStore } from "../store";
import Checkbox from "./beyond/primitives/checkbox";

type Props = {
  /** The Minecraft name of the account. */
  player: string;
  /** The tick at first, onChange hears every click. */
  on: boolean;
  onChange: (on: boolean) => void;
  readOnly?: boolean;
};

/** The box "Also take operator away", in the question that removes an admin and in the form that takes the admin role. It names the servers where they are an operator right now, and is not there without any. */
export default function DeopBox({ player, on, onChange, readOnly }: Props) {
  const { t } = useTranslation();
  const now = namesOf(operatorOn(useStore((s) => s.real), player));
  const [ticked, setTicked] = useState(on);
  // Once shown it stays, or the focus goes with it when someone else was faster.
  const [servers, setServers] = useState(now);
  if (now && now !== servers) setServers(now);
  if (!servers) return null;
  return (
    <Checkbox
      checked={ticked}
      readOnly={readOnly}
      onCheckedChange={(next) => {
        setTicked(next);
        onChange(next);
      }}
    >
      {t("accounts.alsoDeop", { player, servers })}
    </Checkbox>
  );
}
