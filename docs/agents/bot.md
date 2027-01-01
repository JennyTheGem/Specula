# Bot and its connection to the backend

The program in `bot/src` and its door in `backend/src/bot`. Under "Between bot and backend" `bot/` is `backend/src/bot/` and `src/` is `frontend/src/`, under "In the bot" every file is in `bot/src/`. What the bot does in a Discord server: [discord.md](discord.md).

## Between bot and backend

- Process: runs as its own docker-compose service/process, not in-process with the Fastify backend; talks to the backend over its internal API only, never by writing the SQLite file directly, so SQLite stays single-writer. That API is a listener of its own in a network with only backend and bot, behind a secret from .env. The bot always calls the backend, never the other way round, and gets no other secret from .env.
- Token and state (contract: `discord`, `setDiscordToken` in `src/api/types.ts`): the backend gives the token only to the bot, never to a browser, and the bot logs in again when it changes. The bot reports its state, name, application id and guilds, the backend keeps the last ones and calls it offline when it stops reporting. A guild is saved for a server only while the bot is in it. After the token is removed the servers keep their Discord settings.
- The Discord bot has a door of its own (`bot/door.ts`, `BOT_PORT`): a second app, every call needs `BOT_SECRET` before its body or route is looked at. Its routes never go on the web port, none of the web ones there.
- What the bot has to do is one line with all of it (`Wanted` in `shared/bot.ts`), built again after `bot.changed()` inside `sessions.change` and every 5 seconds. Its token is stored only through `bot.setToken`, removed only through `bot.removeToken`, and leaves only there. Each one gets a `tokenSetAt` that none had before.
- What the bot reports (`bot/state.ts`) is checked like anything from outside, and only counts with the `tokenSetAt` of the token that is stored now. `bot.seen()` has it for the pages: without an open stream it is offline. Reading a report holds up the pages, so each one makes the next wait unread: 10 seconds after a refused one, the largest or one with an outage, else less by its size. A Discord server with an outage is only an id in `away`, and what was last seen of it stays: one that is missing in a report is one the bot has left.
- For the pages (`backend/src/discord.ts`): GET `/api/discord` is for whoever manages any server, cut to size by `botFor`. PUT and DELETE `/api/discord/token` are only for the main owner. The event `discord` is sent only in `news` there: it compares what GET shows after each `bot.onChange` and each look of the live data. What a person did is told at once, what the bot or a script did is gathered for a second, and while that waits nothing is read: the list can be 4 MB. A person's change of something GET shows calls `bot.changed()` inside `sessions.change`, never `live.send`.

## In the bot

- `main.ts` only calls `run` (`run.ts`). `backend.ts` keeps the connection, `discord.ts` the one login, `guilds.ts` reads what the backend gets to know. Each takes what it needs as arguments, tests run the real discord.js against `testDiscord.ts`.
- Its environment is only BOT_SECRET and BACKEND_URL (`config.ts`), with a SECRET_KEY in it the bot stops.
- Only `log.ts` writes, a lint rule keeps it so. Of an error it writes name, code, status and method (`writeError`), never its text: discord.js puts links and tokens there. No names of people or Discord servers either.
- A login counts only while it is the newest one, everything it still says later is ignored. One that is ended never connects again (`makeLogin`): discord.js alone would, half a second later.
- A right that is not in `HARMLESS` gives a role power, also one that Discord adds later. Its test names both kinds, so a new one in discord.js has to be sorted in. What channels give is read from what Discord sends (`watchChannels`), since discord.js drops a channel of a kind it does not know.
