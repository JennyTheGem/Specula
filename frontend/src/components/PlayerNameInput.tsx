import type { ComponentProps } from "react";

import Input from "./beyond/primitives/input";

/** For a Minecraft name on a public page. */
export default function PlayerNameInput(props: ComponentProps<typeof Input>) {
  return <Input maxLength={16} autoComplete="off" autoCapitalize="off" spellCheck={false} {...props} />;
}
