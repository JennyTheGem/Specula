import { Client, Events, GatewayIntentBits } from "discord.js";

// Until the setup wizard stores the token, it comes from .env.
const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error("DISCORD_TOKEN is not set, see .env.example");
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.once(Events.ClientReady, ({ user, guilds }) => console.log(`${user.tag} is online in ${guilds.cache.size} servers`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await client.destroy();
    process.exit(0);
  });
}

await client.login(token);
