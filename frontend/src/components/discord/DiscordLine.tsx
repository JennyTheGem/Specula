import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { useAccount } from "../../store";
import { useHandOn } from "../../useHandOn";
import Button from "../beyond/primitives/button";

const toTitle = () => document.querySelector<HTMLElement>("h1");

function ToSetUp({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const link = useRef<HTMLAnchorElement>(null);
  useHandOn(link, toTitle);
  return (
    <Button asChild tone="link" className="roomyLink">
      <Link ref={link} to={`/servers/${serverId}/discord`}>
        {t("discord.toSetUp")}
      </Link>
    </Button>
  );
}

/** Without a bot the way to a server's Discord page, in place of its entry in the nav. Only the main owner can set one up, everyone else reads that. */
export default function DiscordLine({ serverId }: { serverId: string }) {
  const { t } = useTranslation();
  const mainOwner = useAccount()?.owner === true;
  return (
    <p className="settings__row settings__more">
      {t("discord.could")} {mainOwner ? <ToSetUp serverId={serverId} /> : t("discord.askSetUp")}
    </p>
  );
}
