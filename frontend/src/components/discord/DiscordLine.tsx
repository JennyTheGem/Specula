import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { useCan } from "../../store";
import { useHandOn } from "../../useHandOn";
import Button from "../beyond/primitives/button";

const toTitle = () => document.querySelector<HTMLElement>("h1");

/** Without a bot the way to a server's Discord page, in place of its entry in the nav. Who cannot set one up reads who can. */
export default function DiscordLine({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const overall = useCan()("manage");
  const link = useRef<HTMLAnchorElement>(null);
  useHandOn(link, toTitle);
  return (
    <p className="settings__row settings__more">
      {t("discord.could")}{" "}
      {overall ? (
        <Button asChild tone="link" className="roomyLink">
          <Link ref={link} to={`/servers/${serverId}/discord`}>
            {t("discord.toSetUp")}
          </Link>
        </Button>
      ) : (
        t("discord.askSetUp")
      )}
    </p>
  );
}
