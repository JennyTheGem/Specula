@goals.md

# Specula

## Status

Architecture decided. The frontend runs on sample data (sign in, setup, servers, dashboard, console, players, mods, a page for each player, accounts with roles, server settings, activity log, own account, settings, the Discord bot, whitelist sign-up, public status, map and report pages). Sign in as `nora` (admin on Survival, helper on Creative), `mira` (moderator) or `jonas` (helper) to see it as they do. `owner` is the main owner, `finja` another owner with two-factor on (any 6 digits are a code, each once), `admin` and any other name an admin for all servers. `lotte` still has the password an admin gave her. `/join/demo` opens a sample sign-up link, `/status/survival` a public status page. Each server can give these two their own background and texts, the sign-up page also a form position. Backend and bot are only scaffolded.

Goals live in goals.json, managed by upgo; goals.md is generated and auto-loaded. Use the upgo CLI (see the upgo skill), never edit either file.

The final logo is in `logos/` (`bare/` without a box, `box/` with one, SVG and PNG sizes).

## What it is

Discord-integrated dashboard and Minecraft server management platform. Self-hosted and privacy-first: data stays on the user's own VPS. Third-party API calls (Mojang skins, the look for a new Specula version, future Modrinth/CurseForge) are togglable settings, not hardcoded, each on its own. The id for a player's name at Mojang has no switch. There is no analytics and no telemetry. Long-term goal is a hosting-style admin panel for the MC server, full control, not just the basics, built in buildable phases (the goal sections).

## Read before you work

The rules for each part are in `docs/agents`. Reading the files of a part is a must before you change it. Nobody reads all of them, a task over several parts reads those of each. Whoever gives work to a subagent names its files in the task. What stands in them is decided, also where it is not built yet. A goal that names a section of CLAUDE.md that is not here means the file of that topic.

| Work | Paths | Read |
|---|---|---|
| Any page, look, texts, loading, buttons | `frontend/src` | [frontend.md](docs/agents/frontend.md), and the row of the topic |
| Server settings, icon, countdown, schedule, maintenance, console, mods, map | `screens/ServerSettings`, `Console`, `Mods`, `ServerMap`, `components/settings` | [server-pages.md](docs/agents/server-pages.md) |
| Players, bans, play hours, skins, forgetting someone, how long personal data stays | `screens/Players`, `Player`, `backend/src/mojang.ts` | [players.md](docs/agents/players.md) |
| `/whitelist`, join requests, invite links | `screens/Join`, `JoinAnswer`, `components/InviteLinks` | [join.md](docs/agents/join.md) |
| Status page with uptime, anything without a session | `screens/StatusPage`, `MapPage`, `ReportPage`, `Join` | [public-pages.md](docs/agents/public-pages.md) |
| Reports, `/report` | `screens/ReportPage`, `reports.ts` | [reports.md](docs/agents/reports.md) |
| Discord page, bans, role, channels and messages in Discord | `screens/Discord`, `components/discord`, `api/discord.ts` | [discord.md](docs/agents/discord.md) |
| The bot, what it hears and reports | `bot/src`, `backend/src/bot`, `shared/bot.ts` | [bot.md](docs/agents/bot.md), for what it does in Discord also discord.md |
| Any route, live data, secrets, calls to other hosts | `backend/src` | [backend.md](docs/agents/backend.md), and the row of the topic |
| Sign in, passwords, two-factor, sessions, roles, owner, activity log | `backend/src/auth`, `backend/src/cli`, `accounts.ts`, `activity.ts`, `shared/access.ts`, `screens/Account`, `Accounts`, `Activity` | [accounts.md](docs/agents/accounts.md) |
| Docker helper, adding and removing servers, start, stop, crash, limits, disk, backups and how many are kept | `backend/src/docker`, `dockerHelper.ts`, `rcon.ts`, `serverFiles.ts`, `servers.ts`, `components/AddServer`, `BackupsPane` | [servers.md](docs/agents/servers.md) |
| Installing, compose, proxy, `.env`, setup wizard | `backend/src/setup.ts`, `setupCode.ts`, `screens/Setup` | [setup.md](docs/agents/setup.md) |

A new rule goes into the file of its topic. It comes into this file only when it holds for every task.

## Public repo

This repo is public. Nothing private goes into a tracked file, a commit message or sample data:

- No local paths, real names, email addresses, private project names, server addresses, IPs, tokens or passwords. Samples use invented players and `example.org`.
- License: AGPL-3.0-only. Code from elsewhere needs a license that fits (MIT, BSD, Apache-2.0, ISC) and keeps its notice. The "Source code" link in the settings stays: the license asks for it.
- Private notes and paths live in `CLAUDE.local.md`, private terms in `internal-terms.local`, secrets in `.env`. All three are gitignored, never force-add them.
- `npm run hooks` once per clone: from then on every commit, its message and every push are checked. Cherry-pick and fast-forward check nothing, only the push does. `npm run check:public` checks by hand. Fix what it finds, never bypass it with `--no-verify`.
- `internal-terms.local` lies in the main checkout only, its worktrees use it too. Without it the check fails, except on GitHub.
- The app itself loads nothing from other hosts: fonts, icons and logos ship with it.

## Done means proven

No proof, no commit and no push (decided 2026-12-27). It holds for every point of a task, small ones too.

- Each point is shown by a test, a command or a picture, and the report says what was really seen. Reading the code is no proof, a green build is none for a button: click it.
- A test counts once it failed without the change. The bad cases count too: wrong input, no right, server off, empty, slow, failed, reload.
- Changed after the proof: prove that point again. Not seen working: say "not checked" and why, never "should work".
- Every change except docs and goals gets a code review with fresh eyes before it reaches `main` (`/coderev`), once for a branch of 2 to 4 related goals and at most about 800 changed lines (decided 2027-01-01). One that touches security gets a security review too (`/security-review`), also once for the branch: passwords, tokens, uploads, commands, addresses from outside, public pages. Sign in, roles, rights, deleting and backups get both at once, before anything is built on top of them.

## Commit messages

`[fe] feat: search in all player lists`: where, what kind, then what users get, in plain words. One topic per commit.

- Where: `[fe]` frontend, `[be]` backend, `[bot]` Discord bot. Two of them: `[fe][be]`. The whole repo, such as docs, goals or tooling: no handle.
- Kind: `feat:`, `fix:`, `fix(security):`, `perf:`, `refactor:`, `docs:`, `chore:`.

## Versions

Frontend, backend and bot each have their own version in their `package.json`. The one in the root is the project's: it goes up with every part, the app shows it at the end of its settings, releases use it.

- Once per commit, right before it: `npm run bump -- patch fe` or `npm run bump -- minor fe be`. It raises the named parts and the project by the same step. Never edit a version by hand.
- Only parts whose users or operators get something new. Commits with only docs, goals or tooling raise nothing.

## Commands

npm workspaces: `frontend`, `backend`, `bot`. Run from the root.

- `npm run dev`: backend on 8080 and frontend on http://localhost:5700 (proxies `/api`). `npm run dev:bot`: the bot, it needs the backend and gets only `BOT_SECRET` and the backend's address of `.env` (`scripts/dev-bot.mjs`), never `SECRET_KEY`. Its token comes from the backend.
- `npm run build`, `npm run lint`, `npm test` (one file: `npx vitest run backend/src/db.test.ts`).
- Dev tools: a nav entry above Settings, on the pages before sign-in a button on top, only in development (`frontend/src/dev`, data in `src/api/sampleDev.ts`). On top the role, the server and slow or failing answers, below them three tabs: Events, Pages, Data. A new event, and a state or page the nav does not lead to, gets its button there, in the group it belongs to (`groups.ts`), with a label of at most 18 letters. Pages the nav has get none.

Backend and bot run as TypeScript directly in Node (22.18+), so no enums or other syntax that needs compiling, and imports end in `.ts`. Their `build` is only the type check.

`npm run dev` adds a `SECRET_KEY` and a `BOT_SECRET` to `.env` when it has none (`npm run make-key`). With a lost key `npm run forget-secrets` deletes what it locked and takes the new one.

A lost password: `npm run reset-password <name>`. A lost owner: `npm run set-owner <name>`, only to an admin. Both work while Specula runs. So does `npm run end-sessions`: it signs everyone out and ends all links. `npm run restore-own <file>` puts an old copy of the database back while Specula is stopped, without a file it lists the copies. A new command on the machine goes through `command` or `accountCommand` in `backend/src/cli/command.ts`, or `run` when it cannot open the database.

Database changes: append SQL to `migrations` in `backend/src/db.ts`, never edit a shipped entry.

## Rules for every part

`src/` is `frontend/src/` here, `store.ts` is in it and `sample.ts` in its `api/`.

- Rules and types both sides need live once in `shared/` (`access.ts`, `activity.ts`, `activityText.ts`, `banTime.ts`, `bot.ts`, `calls.ts`, `command.ts`, `commandText.ts`, `contract.ts`, `game.ts`, `gameRules.ts`, `minecraftVersions.ts`, `mods.ts`, `savedCommands.ts`, `server.ts`, `visible.ts`, `device.ts`, `text.ts`, `playerName.ts`, `playHours.ts`, `playerPage.ts`, `newServer.ts`, `setupCode.ts`, `serverIcon.ts`, `serverDiscord.ts`, `joinLinks.ts`, `joinPage.ts`, `joinRequests.ts`, `maintenance.ts`, `pageLook.ts`, `pageTexts.ts`, `wallTime.ts`). Files in `src` pass most of them on, `activityText.ts`, `command.ts`, `gameRules.ts`, `minecraftVersions.ts`, `mods.ts`, `newServer.ts`, `setupCode.ts` and `serverIcon.ts` are imported from there. It imports nothing from outside, and the backend never imports from `frontend`.
- Rights: `shared/access.ts` says who may do what, for the backend, for the pages (`useCan` in `store.ts`) and for `sample.ts`. What a role may not do is not shown. `shared/visible.ts` says what each account gets of a server and which live events: a new field of `Server` or a new event needs its line there, or it reaches nobody.
- The backend checks the right on every call and filters every live event: only servers the account can see, no log lines or backups without admin, no whitelist or bans for helpers. The UI only hides.
- A name only goes into a command when it fits `isServerName` (`playerName.ts`), also one the server gave: on an offline server someone can be called `@a`.
- Player identity: whitelist/ban/player records keyed by Mojang UUID, not username, since usernames change. Minecraft's commands only take names, so after each one the backend looks for the UUID in the game's own file. Outside of maintenance those files are right, during it SQLite.
- From the start, not once it is needed: the UUIDs above, one service for server control ([servers.md](docs/agents/servers.md)) and an adapter for the map ([server-pages.md](docs/agents/server-pages.md)).
- Every change by a person lands in the activity log, without passwords or tokens.
- Feature toggles: each server can have individual features (e.g. whitelist flow, live map) enabled/disabled in its config; the dashboard only shows what's turned on for that server.

## Linux and Windows

Everything runs on both (decided 2026-12-27): installing, building, developing, tests and later the Docker setup. A change is done when it works on both.

- GitHub installs, builds and tests every push on both (`.github/workflows/check.yml`), except when only docs or goals changed. Red: fix it before anything else. Its actions are pinned to a commit.
- Paths with `node:path`, imports with the exact upper and lower case of the file name, scripts in Node and never in one shell, CRLF and LF both read.
- `.npmrc` turns install scripts of packages off: npm 10 would compile better-sqlite3 although it ships ready for both, which needs make and Python. It also keeps foreign code from running at install. A package that needs its script is not for us.
- Docker: its socket on Linux, Docker Desktop on Windows, worlds in one Docker volume as decided in [servers.md](docs/agents/servers.md), so no path of the host is ever sent to Docker.

## Stack (decided)

- Frontend: React + TypeScript
- Backend: Node + Fastify + SQLite (better-sqlite3, plain SQL, hand-rolled migrations, no ORM)
- Discord bot: discord.js, runs as its own process/container, not in-process with the backend
- MC server control: RCON for commands/status polling; container start/stop/restart, recreate-from-template, and live console. The backend never talks to Docker. A small helper of ours does (own container, no network, only Node's own modules), over a Unix socket that only these two share. It knows create, start, stop, remove, list, state, stats, logs and join, only for our own Minecraft servers and from one fixed template (see [servers.md](docs/agents/servers.md)).
- Live updates: one event stream (SSE) per tab for everything live, the console log too, and only for those with the right. Commands are normal calls. No WebSocket, so there is one set of checks.
- Repo shape: monorepo (frontend + backend + bot together)
- Deployment: Docker / docker-compose
