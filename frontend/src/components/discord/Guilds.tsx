import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import type { DiscordBot, Server } from "../../api";
import { sameNamed } from "../../api/discord";
import { useStore } from "../../store";
import Avatar from "../beyond/primitives/avatar";
import Button from "../beyond/primitives/button";
import DropdownMenu from "../beyond/primitives/dropdownMenu";
import ListRow from "../beyond/primitives/listRow";

const pageOf = ({ id }: Server) => `/servers/${id}/discord`;
const TO_TITLE = { state: { toTitle: true } };

const Servers = ({ servers, current }: { servers: Server[]; current: string }) => (
  <span className="guildServers">
    {servers.map((server) =>
      server.id === current ? (
        <span key={server.id}>{server.name}</span>
      ) : (
        <Button key={server.id} asChild tone="link" className="roomyLink">
          <Link to={pageOf(server)} {...TO_TITLE}>
            {server.name}
          </Link>
        </Button>
      ),
    )}
  </span>
);

type Props = {
  bot: DiscordBot;
  /** The id of the server whose page is open. */
  current: string;
  /** Leads to what is set for it. */
  onCurrent: () => void;
};

/** The Discord servers the bot is in, each with the Minecraft servers that belong to it. */
export default function Guilds({ bot: { guilds }, current, onCurrent }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const servers = useStore((s) => s.servers);
  const nameOf = (server: Server) => guilds.find((guild) => guild.servers.includes(server.id))?.name;
  const doubles = sameNamed(guilds);
  const without = servers.filter((server) => nameOf(server) === undefined);

  return (
    <section className="settings guilds" aria-labelledby="discord-guilds">
      <h3 id="discord-guilds">{t("discord.guilds")}</h3>
      {guilds.length === 0 ? (
        <p>{t("discord.noGuilds")}</p>
      ) : (
        <ListRow.Group aria-labelledby="discord-guilds">
          {guilds.map(({ id, name, servers: ids }) => {
            const own = servers.filter((server) => ids.includes(server.id));
            const idLine = doubles.has(id) && t("discord.guildId", { id });
            const exact = idLine ? `${name}, ${idLine}` : name;
            return (
              <ListRow
                key={id}
                title={name}
                leading={<Avatar name={name} shape="rounded" decorative />}
                description={
                  <>
                    {idLine && <span className="guildId selectable">{idLine}</span>}
                    {own.length ? <Servers servers={own} current={current} /> : t("discord.noServers")}
                  </>
                }
                actionsLabel={exact}
                showActions="always"
                actions={
                  own.length === 0 &&
                  servers.length > 0 && (
                    <DropdownMenu align="end" returnFocus={false} items={servers.map((server) => ({ id: server.id, label: server.name, onSelect: () => (server.id === current ? onCurrent() : void navigate(pageOf(server), TO_TITLE)) }))}>
                      <Button size="sm" tone="secondary" aria-label={t("discord.chooseFor", { name: exact })}>
                        {t("discord.choose")}
                      </Button>
                    </DropdownMenu>
                  )
                }
              />
            );
          })}
        </ListRow.Group>
      )}
      {guilds.length > 0 && without.length > 0 && (
        <div className="guilds__without">
          {t("discord.without")} <Servers servers={without} current={current} />
        </div>
      )}
    </section>
  );
}
