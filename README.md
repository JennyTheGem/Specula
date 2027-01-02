<img src="logos/bare/specula.svg" alt="" width="88">

# Specula

Run your Minecraft servers from one page on your own VPS. Start and stop them, answer join requests, read the console and take backups, on a computer or a phone. Players ask to join from Discord.

![The dashboard of a server: power switch, players, join requests, whitelist, backups, console and map side by side](docs/images/dashboard.webp)

> **Early, and not ready to run a server yet.** Everything in the pictures works, but on made-up sample data. So far the backend has sign-in and accounts, and it adds and removes servers. Starting real ones and the Discord bot come next. [What works and what doesn't](#what-works-today) has the list.

## One page per server

The switch, the players, the whitelist, the backups, the console and the map share one screen, so you can see who is online while you type a command. Commands you need often become buttons above the console.

If people are still playing, restart, stop and backup ask first: do it right away, or after a countdown of up to 30 minutes that players read in the game chat, with your own message if you like. A backup stops the server, copies the world and starts it again.

Backups and restarts can also happen on their own, on the days and at the time you pick per server. The countdown starts early enough for them to be on time.

Maintenance closes a server while you work on it. The players you pick can still join, and so can Minecraft operators, owners and admins for all servers, unless you turn that off. You can leave everyone else a message.

Several servers run side by side. Right-click one, in the list or in the menu, for everything you can do with it.

![The list of servers with the right-click menu of one of them](docs/images/servers.webp)

## Joining from Discord

A player types `/whitelist` in your Discord and gets a private link that works once, for five minutes. The page already knows who they are on Discord, so they only fill in their Minecraft name (or add it to `/whitelist`), and a note if your server asks for one. You see the request with their note and accept it with one click.

The page can look like your server: your own picture, GIF or video behind it, the form in the middle or at the side, and your own texts in English and German.

![Left: the form a player fills in. Right: the same request waiting in the dashboard](docs/images/join.webp)

## A page for every player

Click a name anywhere to see when that person first joined, how long they played on each of the last 14 days, and their deaths, mobs, blocks and distance. Kicks and bans are listed with their reason and who did it. You can kick, ban or whitelist them from the same page. The list of players also shows at which hours of the week people play.

![The page of a player: actions and Discord name on the left, playtime per day and stats on the right](docs/images/player.webp)

## Pages for everyone

An admin can give a server a status page that needs no sign-in: whether it is online, and as much more as you switch on, such as the player count, the address, the world map, how to join or how much of the last 90 days it was online. It can have its own background and texts too. In the dashboard the map opens beside the menu, and it can have a public page as well. With a report page, players without Discord can tell your team about someone. Every one of these pages stays private until you make it public.

![The public status page of a server: online with 5 of 20 playing, its address, and a chart of the last 90 days](docs/images/status.webp)

## Who may do what

Whoever sets up Specula is its main owner. There is always exactly one. They can hand that over to another owner or an admin for all servers, and stay an owner themselves. They can also make an admin for all servers an owner and take that back, and an owner can give the role up. An admin for all servers can do everything on every server. So can an owner, but only the main owner can change or remove an owner's account.

Everyone else gets a role per server: admin, moderator or helper. Someone can be an admin on one and a helper on another, and a server without a role does not show up for them. An admin of one server can do everything there, console and backups too, but only an owner or an admin for all servers can change its memory and CPU, pick its Discord server, remove it or add another one.

An activity log shows owners and admins for all servers who did what and when, from sign-ins and bans to console commands and backups.

Everyone can see where their own account is signed in and sign out any of those devices. Changing the password signs out all the others.

![The list of accounts with their roles: the main owner, another owner, two admins, a moderator, a helper and an admin of one server](docs/images/accounts.webp)

| Role | Can do |
| --- | --- |
| Main owner | Everything an owner can, sets the token of the Discord bot, and nobody else can change or remove this account |
| Owner | Everything an admin for all servers can, and only the main owner can change or remove this account |
| Admin for all servers | Everything on every server, and manages accounts, the Discord bot except its token, and new servers |
| Admin of one server | Everything on that server: power, console, backups, players, mods and settings, except its memory and CPU, picking its Discord server and removing it |
| Moderator | Answer join requests, read reports, kick, ban, and edit the whitelist |
| Helper | Answer join requests |

## On your phone

Every page has a phone layout, down to 320 pixels wide. A long press opens the same menu a right-click does.

![Dashboard, players, console and the menu of a server on a phone](docs/images/phone.webp)

## Dark or light

Dark is the default. Light is a switch in the settings, with colours of its own.

![The same dashboard in light mode](docs/images/light.webp)

## Your colour

Pick any accent colour and the whole app follows, including the light behind the glass. A colour that would be hard to read is adjusted until text on it reaches a contrast of 4.5 to 1. A server can have its own colour, for its pages and its tile. You can also change text size and spacing, or turn the light and the motion off.

![The dashboard in violet, blue, amber and rose](docs/images/accents.webp)

The app speaks English and German.

## What works today

| Part | State |
| --- | --- |
| Web app | With `npm run dev` everything works on sample data: setup, sign in, servers, dashboard, console, players with a page for each, accounts with roles, server settings, the Discord bot, an activity log, whitelist link, public status, map and report pages, your account with its open sessions, settings. A build runs on the backend and says so where that cannot do something yet |
| Backend | Has its database, sign in, accounts with roles, the open sessions and the activity log. It adds and removes servers, but cannot start them yet |
| Discord bot | Signs in, makes its channels and answers /whitelist with a private link to the sign-up page |
| Docker setup | `npm run docker` starts the page, the backend and the Discord bot in locked-down containers, [docs/docker.md](docs/docker.md) says how. It has no HTTPS of its own yet |

Something broke, or someone broke in? [When something went wrong](docs/when-something-went-wrong.md) says what to do.

[goals.md](goals.md) is the full list of what I plan to build.

## Try it

You need [Node](https://nodejs.org) 22.18 or newer.

```bash
git clone https://github.com/JennyTheGem/Specula.git
cd Specula
npm ci
npm run dev
```

Open http://localhost:5700. The first visit asks for a setup code, which the page shows you as long as it runs on sample data, and walks you through the setup. After that, any name and password sign you in as an admin for all servers. `owner` is the main owner, `finja` another owner whose sign in also asks for a code (any 6 digits, each once, never `000000`), `nora` is an admin on Survival and a helper on Creative, `mira` is a moderator and `jonas` a helper, so you can see what they see. `lotte` got her password from an admin and has to choose her own first. The password `wrong` shows what a failed sign-in looks like.

To see the page a player gets from Discord, open http://localhost:5700/join/demo. The sample's status page is at http://localhost:5700/status/survival.

**Dev tools** in the nav switches between the roles, opens the pages that are hard to reach and makes things happen, such as a crash or a join request. Its first switch changes from the sample data to the real backend, which writes its setup code into the terminal. It is only there in development.

## How it will fit together

```mermaid
flowchart LR
  You([You]) --> Web[Web app]
  Player([Player]) -->|/whitelist| Bot[Discord bot]
  Web --> Backend
  Bot --> Backend
  Backend --> DB[(SQLite)]
  Backend --> Helper[Docker helper]
  Helper --> A[Survival]
  Helper --> B[Creative]
```

Each Minecraft server gets its own Docker container. The backend never touches Docker directly: a small helper does, and it only knows a few calls for these servers. The bot runs on its own, so a Discord outage does not take the dashboard down.

Before every start, Specula writes a server's `server.properties` anew from its settings. Lines you add to that file by hand do not stay.

Your worlds, backups and accounts stay on your VPS. The web app loads its fonts and icons from your own server and nothing from anyone else's.

## Working on it

| Folder | What is in it |
| --- | --- |
| `frontend` | React and TypeScript, built with BeyondUI components that are copied into the repo |
| `backend` | Fastify and SQLite |
| `bot` | discord.js |

```bash
npm run build
npm run lint
npm test
npm run hooks
```

The last one, once per clone, makes git refuse commits and pushes with local paths, addresses, tokens or your own private words. Those go into `internal-terms.local`, one per line. The file stays on your computer and can be empty.

[docs/design-system.md](docs/design-system.md) has the design rules. [CLAUDE.md](CLAUDE.md) has the rules for every change, [docs/agents](docs/agents) the architecture and the reasons behind it, one file for each part.

## License

[AGPL-3.0](LICENSE). You can run Specula for free, change it and pass it on. If others use your changed version, also over the internet, you have to offer them its source code.

The copied [BeyondUI](frontend/src/components/beyond/LICENSE) components are MIT, the [Outfit](frontend/public/fonts/OFL.txt) font is under the SIL Open Font License.

Specula is not affiliated with Mojang or Microsoft.
