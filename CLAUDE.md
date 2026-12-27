@goals.md

# Specula

## Status

Architecture decided. The frontend runs on sample data (sign in, setup, servers, dashboard, console, players, a page for each player, accounts with roles, server settings, activity log, own account, settings, the Discord bot, whitelist sign-up, public status and map pages). Sign in as `mira` (moderator) or `jonas` (helper) to see it as they do. `owner` is the owner, `admin` and any other name an admin. `/join/demo` opens a sample sign-up link, `/status/survival` a public status page. Each server can give these two their own background and texts, the sign-up page also a form position. Backend and bot are only scaffolded.

Goals live in goals.json, managed by upgo; goals.md is generated and auto-loaded. Use the upgo CLI (see the upgo skill), never edit either file.

The final logo is in `logos/` (`bare/` without a box, `box/` with one, SVG and PNG sizes).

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
- Every change except docs and goals gets a code review with fresh eyes before its commit (`/coderev`). One that touches security gets a security review too (`/security-review`): sign in, roles, rights, passwords, tokens, uploads, commands, addresses from outside, public pages, deleting, backups.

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

- `npm run dev`: backend on 8080 and frontend on http://localhost:5700 (proxies `/api`). `npm run dev:bot`: the bot, needs `DISCORD_TOKEN` in `.env` (see `.env.example`).
- `npm run build`, `npm run lint`, `npm test` (one file: `npx vitest run backend/src/db.test.ts`).
- Dev tools: a nav entry above Settings, on the pages before sign-in a button on top, only in development (`frontend/src/dev`, data in `src/api/sampleDev.ts`). On top the role, the server and slow or failing answers, below them three tabs: Events, Pages, Data. A new event, and a state or page the nav does not lead to, gets its button there, in the group it belongs to (`groups.ts`), with a label of at most 18 letters. Pages the nav has get none.

Backend and bot run as TypeScript directly in Node (22.18+), so no enums or other syntax that needs compiling, and imports end in `.ts`. Their `build` is only the type check.

`npm run dev` adds a `SECRET_KEY` to `.env` when it has none (`npm run make-key`). With a lost key `npm run forget-secrets` deletes what it locked and takes the new one.

Database changes: append SQL to `migrations` in `backend/src/db.ts`, never edit a shipped entry.

## Backend rules

- `app.ts` has the order: `shield` (headers, Host, Origin, proxy) before `gate`, so nothing from elsewhere reaches a session. The shield adds no route, the gate would not see it.
- Every call that changes something sends `x-specula: 1` and only JSON. `request.address` is where it comes from, never `request.ip`, `request.host` or a forwarded header.
- A password check calls `limits.begin` before scrypt and `done` in a `finally`.
- The built app runs under the Content-Security-Policy in `http/shield.ts`: no inline script or style in `index.html`, no other hosts. What it blocks shows only behind `http/pages.ts`, never on the dev server. A page that is not ours, such as the map, gets `FRAMED_CSP`.
- Every answer is `no-store` unless its route sets another `cache-control`.
- A new route says who may call it: `config: { access }`, the values are `RouteAccess` in `backend/src/auth/gate.ts`. Without it the start stops. A route of one server has `:server` in its address and `{ right }` as access. It also gets its line in `LINES` of `gate.test.ts`, and a body gets a schema with `additionalProperties: false`.
- `request.me` is who asked when the call came, good for reading only. A change runs in `sessions.change`, calls `askAgain(parts, request)` first and reads its target there too, after everything slow. A dangerous one passes `{ confirmed: true }`, one that needs the password every time goes through `withPassword` (`signIn.ts`). To refuse, throw a `Refusal`: it undoes the change.
- A session ends only through `end` in `sessions.change`, so that `onEnd` closes what it has open. The log entry goes into the same change.
- What is stored encrypted goes through `parts.secrets` into the table `secrets` and nowhere else.
- Tests get a filled app and a browser with cookies from `testAccounts.ts`.

## Every action answers at once

Nobody clicks and wonders (decided 2026-12-27). The dev tools have "slow answers" and "fail", try every new action with both.

- Small things that can be taken back and whose result is known show it at once and wait in the background: join requests, whitelist, unban, switches, saved commands. When it fails, the old state comes back in its place and a message says so. An answer that comes late or in another order never brings back an old state.
- What the server has to do first, or what is dangerous, shows that it runs: start, stop, backup, kick, ban, restore, removing a server, account or backup, everything with a password or token. Its button shows loading, cannot be pressed twice, and nothing says done before it is.
- Everything that loads has four looks: loading, empty, failed with a way to try again, and filled. Loading keeps the space, so nothing jumps.
- The keyboard focus stays where it was, also when a row leaves, and a screen reader hears the result.
- How (`frontend/src/actions.ts`): `instant` for the first kind, `run` with `useRunning` for the second, never a `busy` of its own beside them (only the forms with a password and the pages before sign in keep theirs). `waiting.ts` lays what still waits over what the backend told, so `Server` in `store.ts` is always what the page shows and `useRealServer` what is true. The success message comes with the answer, an `instant` that failed offers to try again, and a newer message about the same thing replaces the old one.
- `useLive` loads and tries again, `Loading` and `Failed` are the looks. The first one shows after 150 ms.
- When live data is gone (`lost`), one line above every page says so and it connects again by itself. What is there stays until the new data is complete, so nothing typed and nothing that waits gets lost.
- The backend sends the event of a change right before or after its answer, handles two calls about the same thing in their order, and every call of the page ends after a time without an answer.

## Linux and Windows

Everything runs on both (decided 2026-12-27): installing, building, developing, tests and later the Docker setup. A change is done when it works on both.

- GitHub installs, builds and tests every push on both (`.github/workflows/check.yml`), except when only docs or goals changed. Red: fix it before anything else. Its actions are pinned to a commit.
- Paths with `node:path`, imports with the exact upper and lower case of the file name, scripts in Node and never in one shell, CRLF and LF both read.
- `.npmrc` turns install scripts of packages off: npm 10 would compile better-sqlite3 although it ships ready for both, which needs make and Python. It also keeps foreign code from running at install. A package that needs its script is not for us.
- Docker: its socket on Linux, Docker Desktop on Windows, world folders as decided in Deployment, their paths built for the system it runs on.

## Frontend rules

- The UI is built with **BeyondUI**. Before writing any component, search its `registry.json` and use what is there (where it lives: `CLAUDE.local.md`).
- Components are **copied** into `frontend/src/components/beyond` with the CLI, never linked: no hardlinks, symlinks, path aliases or imports into the BeyondUI repo. Add one from `frontend/` with `beyondui add <name>`.
- Commit `frontend/.beyondui/base.json`, `update` merges from it. Style through the CSS variables in `src/app.css` before editing a copy.
- German and English from the start: every visible text goes through `t()`, with the key in both `src/i18n/en.json` and `de.json` (a test compares them).
- Rules and types both sides need live once in `shared/` (`access.ts`, `activity.ts`, `contract.ts`, `device.ts`, `text.ts`), the files in `src` with these names pass them on. It imports nothing from outside, and the backend never imports from `frontend`.
- Rights: `shared/access.ts` says who may do what, for the backend, for the pages (`useCan` in `store.ts`) and for `sample.ts`. What a role may not do is not shown.
- Pages get data only through `src/api`: `types.ts` is the contract, `sample.ts` the stand-in, `index.ts` picks one. `connect()` feeds `src/store.ts`, pages read from there.
- Server settings (`screens/ServerSettings.tsx`): one key of `ServerSettings` in `types.ts` per section, one component with `SectionProps` per section. The page keeps only what someone changed and sends only that, everything else follows the saved values. The backend checks every field again (`CHECKS` in `sample.ts`, shared rules in `serverRules.ts`). Its tabs are links below `/servers/:id/settings` and share one draft and one Save bar: a new tab is a line in `TABS` and its content in `Form`. Loading, draft and saving are in `settingsDraft.ts`, which the Discord page uses too.
- The app runs in `createBrowserRouter` because only that one has `useBlocker` for unsaved changes. The routes stay in `App.tsx`. A test that opens the server settings needs `createMemoryRouter`.
- Where a new page goes: something of one server to that server's links in the nav, accounts and people to the Account entry as a tab (`accountPages.ts`), how this browser looks to the settings. A new entry at the bottom of the nav only when it is none of these.
- Public pages: `/status/:id` (`src/api/statusPage.ts`) and `/map/:id` (`mapPage.ts`) need no session, the whitelist page has its link. `/map/:id` also opens for everyone who can see the server, while it is private. A page that is off answers like an unknown server, a part that is switched off is not in the answer, and a crash is only offline. All three are sections of `ServerSettings` (`join`, `status`, `map`) with a `PageFold` each on the Pages tab, the first two share `LookFields` and `OwnTexts`. `api/samplePages.ts` holds what is saved for each server and its files: a new page goes in there, so `forget` clears it with its server. `useLive` keeps a page current.
- Minecraft's own settings: `src/api/game.ts` holds the types, the limits and `isGameValue`, the one check for the form and the backend. A new setting goes into the type, `LIMITS` or a list, `CHECKS`, the sample and the `game` texts, then into `components/settings/GameSection.tsx`, or `RulesSection.tsx` for a world rule. Seed and hardcore are never saved. World rules work at once, on a running server the rest waits for the restart, so `Server.maxPlayers` is the limit that runs.
- Design: read `docs/design-system.md` before styling. Docked nav, one board per server in edge to edge columns of glass over one slow light, Outfit, tokens only. Dark is the default, light a choice in the settings, never the system's: a colour needs a value in `:root` and in `:root.light` of `src/app.css`. Nothing floats. People can change the accent, so never hardcode a green.
- Icons: only BeyondUI's animated plain pack, `<DrawnIcon icon={trash} />` from `components/beyond/icons`. `filled` for the current page, `dashed` for anything disabled or not there. If the pack lacks an icon, do not take one from elsewhere: ask the maintainer to add it to BeyondUI.
- A server's accent (`Server.accent`) goes through `src/accent.ts`: `isAccent` checks it, `ServerTile` draws its tile. Never draw a server's letters with a bare `Avatar`.
- Restart, stop and backup go through `askWhen` (`src/when.ts`): with players online it asks right away or after a countdown, else it just runs. While a countdown runs it always asks, because doing it now ends that one. The countdown is `Server.countdown` with `api.plan` and `cancelPlan` (admins), its rules are in `src/countdown.ts`. Steps and chat texts are per server, on the Countdown tab of its settings (`components/settings/AnnounceSection.tsx`).
- Planned backups and restarts (`src/schedule.ts` has the rules): `schedule` in the server settings, `Server.nextJob` for the dashboard, `api/sampleSchedule.ts` runs them. Times are in the time zone of the host (`SetupInfo.timeZone`).
- Maintenance (`src/maintenance.ts` has the rules, `components/MaintenanceSwitch.tsx` on the dashboard and in the server settings): `Server.maintenance` for everyone who sees the server, `api.maintenance`, `startMaintenance` and `endMaintenance` for admins. It is no state: the server can run, stop, crash, count down and do its jobs meanwhile, and only the switch ends it.
- How the backend does it, since Minecraft has no such mode: it keeps the mode, the picked players and the text in SQLite. While it is on, the server gets a `whitelist.json` with only the picked players and the admins who always join, and `white-list=true`, by `whitelist on` and `whitelist reload` over RCON or before the start. The real whitelist and its on or off stay in SQLite, edits, accepted requests and a saved setting go there, and the bot tells an accepted player that it is after maintenance. Afterwards it is written back, or switched off when the server had none. `enforce-whitelist` stays false always, else the reload throws out those who may stay. Whoever has to go is kicked over RCON with the text.
- Who can always join is `ServerSettings.maintenance` (operators and admins of Specula, both on at first), `mayJoin` in `src/maintenance.ts` is the one rule, a ban always wins. An admin counts by `Account.minecraftName`, set in the own account: unique ignoring case, gone with the admin role or the account. The backend looks it up at Mojang (if that is on), keeps the UUID beside it, and writes the whitelist again when a name, a role or the setting changes during maintenance.
- Operators pass a Minecraft whitelist by themselves. With their setting off the backend kicks an operator who joins with the text, and never touches `ops.json`. An operator could still switch the whitelist off in the game. On a server in offline mode a name proves nothing.
- The text for someone who tries to join: Minecraft always answers with its own whitelist line. Fabric, NeoForge and Forge need a small server mod of ours that swaps it, Paper (if it comes) takes it from `messages.whitelist` in `spigot.yml`, read at its start, or at once from a plugin on `ProfileWhitelistVerifyEvent`. Vanilla cannot, so its form says that only kicked players read the text.
- When people play (`src/playHours.ts` has the rules, `PlayHoursPane.tsx` on the players page): the most players at once in each hour of the last 7 days, for whoever has the right for players. The schedule offers the quietest time from it. The backend notes one row per server and whole hour from its RCON polling, null when the server did not run in it, and deletes them after 8 days (`api.playHours`).
- Uptime on the status page (`src/uptime.ts` has the rules, `UptimeChart.tsx`): whole minutes online, offline and under maintenance per day. The backend adds these three, in seconds, to the hour rows above and records nothing twice. Before it deletes an hour it adds it to one row per server and day (the date in the host's time zone), and deletes those after 90 days or with their server. What is missing was not measured, such as while Specula was off.
- Every stop counts as offline, a crash or not: if chosen stops were left out, strangers would know that the rest were crashes. Only maintenance does not count, whatever the server does meanwhile, because the page tells everyone about it anyway. So a planned stop that should not count goes under maintenance. Strangers get minutes per day, no times and no reasons. From the minutes anyone can still work out when a stop began that goes on or went over midnight.
- Settings saved before a part of the status page existed get its default (`readStatusPage`), the backend reads them the same way. The page ignores `look.form`.
- Dangerous actions ask for the password again when it was typed more than 10 minutes ago, signing in counts. A new one: `needPassword()` last in `sample.ts`, "Asks" in `types.ts`, then run it through `attempt` with a `question`, or `askSure` first when it asks anyway (`src/sure.ts`). Handing over ownership needs it every time: the password goes into the call itself (`send` of `askPassword`).
- Player page (`screens/Player.tsx`, `/servers/:id/players/:name`): every row's name is a link to it. `components/playerActions.tsx` has the actions for lists, menus and this page. The answer is `api.player`, its sample is `api/samplePlayers.ts`: `change` and the actions in `sample.ts` tell it what happened. A helper gets only players who are online or ask to join, without whitelist, kicks and bans, and only the Discord name of an open request. A kick and a ban both take a reason (`prompt()` and `components/BanDialog.tsx`): the backend makes it one line of at most 200 characters without control characters (`plain` in `shared/text.ts`) before it goes into the command, the history and the message to the player.
- Its real data later: deaths, mobs, blocks, distance and total playtime from Minecraft's own `stats/<uuid>.json` in each world (play time in ticks, 20 a second). First seen, visits and playtime per day come from the join and leave events Specula records itself, who accepted, kicked or banned from its activity log.
- Temporary bans (`src/banTime.ts`, sample: `api/sampleBans.ts`): `Server.banned` holds `{ player, until, reason }`. Minecraft has no bans that end by themselves, so the backend stores `until`, takes only the offered lengths, and lifts the ban with `pardon` when the time is up, also right after a start when it passed meanwhile and once the server runs when it was stopped then. Only a ban without an end takes the player off the whitelist, or they could not join after the other kind either. It logs `banEnded` by `"server"`.
- Saved console commands (`src/savedCommands.ts` has the limits and `commandProblem`): `Server.commands`, only for those with the console. The backend stores them per server in SQLite, checks every save with the same function, and runs a saved one only through the normal `command` call. The log gets the button's name, never the command.
- The console asks before a command that is hard to take back (`src/dangerousCommand.ts`): stop, op, whitelist off, save-off, and what hits everyone. Only a question, no right: an admin may send any command.
- Discord (`screens/Discord.tsx`, `/servers/:id/discord`, admins only): what the bot does for this server is `ServerSettings.discord` (`components/settings/DiscordSection.tsx`), saved by the Save bar. Below it the one bot of the install, the same on every server's page (`components/discord`): its token, state, invite and Discord servers. Without a token the bot comes first. Types and rules are in `api/discord.ts`, the sample in `api/sampleDiscord.ts`. A page that tells people to type /whitelist asks `takesRequests` first.
- The Account entry of the nav is three pages with tabs (`components/AccountArea.tsx`): `/account` for everyone, `/accounts` and `/activity` for admins. Without them there is no tab row. Their title and tabs are in the area, so the pages have no h1.
- The own account (`screens/Account.tsx`, `components/account`, the Minecraft name only for admins): what belongs to the person goes there, what only this browser keeps goes to the settings. An `ended` event or a `session()` that is gone leads to the sign in page, which says so (`store.ts`).
- Activity log (`screens/Activity.tsx`, admins only): types and groups in `shared/activity.ts`, its rules and sample in `api/sampleActivity.ts`. A new action that changes something calls `activity.add(who, { kind, ... }, server)` in `sample.ts` once it worked, never in a page. The new kind goes into `Deed` and `GROUP_OF`, its sentence into `activity.did` in both languages and `useWords`, its call into the secrets test. `"schedule"` and `"server"` stand for what nobody pressed.
- Nothing secret goes into it: no password, token, code or link, no values of settings, and a failed sign in names only an account that exists. A command keeps its arguments only when it is one of Minecraft's own that carries no secret (`OPEN` in `sampleActivity.ts`), behind any other they are cut, also after `run`. Web addresses in commands and reasons are cut too. The backend filters and pages it, keeps names as text beside the ids, and deletes entries after 90 days.
- In the app the map is a page of the server, `/servers/:id/map` (`screens/ServerMap.tsx`), for everyone who can see it. Links in the app lead there, only the settings and the status page point to `/map/:id`. Both pages show `FullMap`.
- The map is a page in a sandboxed frame (`Server.map`), `public/sample-map.html` stands in for BlueMap.

## What it is

Discord-integrated dashboard and Minecraft server management platform. Self-hosted and privacy-first: data stays on the user's own VPS. Third-party API calls (Mojang skins, future Modrinth/CurseForge) and any analytics/telemetry are togglable settings, not hardcoded; an admin can disable either independently. Long-term goal is a hosting-style admin panel for the MC server, full control, not just the basics, built in buildable phases (the goal sections).

## Stack (decided)

- Frontend: React + TypeScript
- Backend: Node + Fastify + SQLite (better-sqlite3, plain SQL, hand-rolled migrations, no ORM)
- Discord bot: discord.js, runs as its own process/container, not in-process with the backend
- MC server control: RCON for commands/status polling; container start/stop/restart, recreate-from-template, and live console. The backend reaches the Docker daemon only through a `docker-socket-proxy` sidecar, never the raw socket. Allowed ops: list/inspect/start/stop/restart/logs, plus create, recreate and remove of Minecraft server containers from one fixed template (see Multi-server for the constraints and trust boundary)
- Live updates: one WebSocket per open console view carries both log lines out and typed commands in; other live feeds (whitelist requests, status) stay on one-way SSE
- Repo shape: monorepo (frontend + backend + bot together)
- Deployment: Docker / docker-compose

## Deployment (decided)

Goal: self-hosted equivalent of a paid MC server provider, not just a dashboard. Setup on a new VPS should be "stand up the Docker stack, done." No manual MC server install/config.

- `docker-compose` brings up the whole stack: dashboard (frontend+backend) and bot. The backend creates the MC servers, the first one from the setup wizard.
- MC server runs in its own container using `itzg/docker-minecraft-server` as the base image; server type is **Fabric** by default (decided 2026-12-26), version and other types stay selectable via its env vars, rather than hand-rolling MC install/version-switching logic.
- This Docker story is a dependency for the rest of Phase 1, not a separate phase. Server start/stop/RCON/console all assume the MC server is the Docker-managed one.
- Target host: VPS, not home/behind-router. No port-forwarding problem to design around.
- Reverse proxy/HTTPS is opt-in, not forced. The core compose file exposes Specula on a plain internal port (e.g. `127.0.0.1:8080`). A Caddy service for automatic HTTPS is included as an optional Compose profile, activated by setting `COMPOSE_PROFILES=proxy` plus a `DOMAIN` value in `.env` (no CLI flags to remember). Users who already run their own reverse proxy on the VPS (Caddy, nginx, Traefik, common on a shared box) leave that profile unset and instead point their existing proxy at Specula's internal port; docs ship a copy-paste config snippet for at least Caddy.
- No passwords over plain HTTP (decided 2026-12-27, replaces "reachable over plain HTTP at the VPS's IP:port"): without a proxy Specula listens on `127.0.0.1` only, so the first setup goes through the Caddy profile, an own proxy or an SSH tunnel. Plain HTTP from outside is an explicit setting in `.env`, and the app then shows a warning. Proxy mode is chosen at install time in `.env` (`COMPOSE_PROFILES`), since a Compose profile can't be toggled from inside the running stack: the wizard's proxy question only tailors the guidance.
- Per-server data (worlds, configs) lives on host bind mounts under `data/servers/<id>/`, not anonymous volumes, so worlds are browsable on the host and the backend (which mounts `data/` read-write) handles backups/restore and the Phase 2 file manager by reading files directly, no MC-container round-trip.

## Multi-server (decided)

Specula manages multiple MC server instances from one dashboard, not just one. A real hosting-panel experience, not a single-server admin tool. Every server-management feature is per-server: pick the target server in the dashboard, or name it in the bot command, before acting.

- Provisioning: servers are added and removed in the dashboard (decided 2026-12-27, replaces "fixed at deploy"). A fresh install has none: the setup wizard creates the first one the same way, exactly one. The backend reaches Docker only through a `docker-socket-proxy` sidecar (no raw socket mount) and creates every container from one fixed template. The client sends only a display name, server type, Minecraft version, memory and CPU caps and an env allowlist, all validated. The backend alone decides image, container name, id, network, host port (next free one of a range set in `.env`) and mount path (`data/servers/<id>/`), and touches only containers that carry its own label.
- Adding: the id comes from the name and is never one that was used before (SQLite keeps them) or whose folder is there, so a new server picks up no old world and no old rights. It starts stopped. Changes to an existing server recreate its container and apply on the next start, not live.
- Removing: only a stopped or crashed server with no backup running, after a confirm. It removes the container and hides the server, and deletes its roles, join links and Discord tie in the same step. World and backups stay in `data/`, deleting those is not part of it.
- Trust boundary: the socket proxy gates by endpoint and method, not by request body, so with create allowed the backend itself is the security boundary: whoever takes it over can start any container on the VPS. Containment is "prevent backend RCE" (validate all RCON and file-manager inputs) and one code path that builds the template. Acceptable for a single-tenant self-hosted box, and adding or removing servers needs an admin.
- Roles (decided 2026-12-27): owner, admin, moderator and helper. Owner and admin are two roles, no text calls the owner an admin. Both are global, moderator and helper are per server. Needs an admin flag on the account, one reference to the owner and a table of account, server and role.
  - Owner: exactly one, the account from the setup. Can do what an admin can, and nobody else can change its role, set its password or remove it. That is all it has more, besides handing over (`handOver` in `src/api/types.ts`): only to an account that is an admin, and always with the password in the same call. The old owner becomes an admin.
  - Its backend: the owner is one row (`id INTEGER PRIMARY KEY CHECK (id = 1)`) that points to an account id with a foreign key, never a flag on accounts, so two are impossible. Whoever it points to can do everything, whatever the admin flag says. A hand over checks owner, target and session and changes that row in one transaction, then sends `owner` to every open admin page. Each live stream of an admin also starts with it, so a reconnect never misses it. Both keep their sessions. Every account endpoint checks the target against that row on the server and drops an `owner` field in the request. Hash a password first, then check session, right and target and write, all in one transaction: a check before the slow hash is old when it writes.
  - Only someone with an own password can become the owner (decided 2026-12-27): whoever set another's password knows it and could sign in as the owner. `Account.ownPassword` is false after an admin created the account or set its password, true after the setup and the person's own change, which refuses the same password again. `handOver` fails with `notOwnPassword`, before it judges the password. Only the person (own account page) and those who manage accounts get the field.
  - Its backend: a column `own_password` on `accounts`, set in the same transaction as the password hash, false by the `reset-password` script too. The hand over reads it in its own transaction, after the slow hash. A sign in compares the hash first, then writes its session only while that hash is still the saved one, or a session with the old password outlives the change. Every change to an account sends `accounts` to the admins, and the mark goes as `password` to that account alone, also at each stream start.
  - The `reset-password` script also works for the owner. If the owner's access is lost for good, a script on the machine names an admin the owner (e.g. `docker compose exec backend npm run set-owner <user>`), never the web page. It writes an activity entry.
  - Admin: everything on every server. Only admins start, stop and restart, use the console, handle backups, add or remove servers and manage accounts. The console is theirs alone because its log shows players' IP addresses and a command can do anything.
  - Moderator: accept or decline join requests, kick, ban, unban, and edit the whitelist.
  - Helper: accept or decline join requests, nothing else.
  - A server without a role does not exist for that account: it gets the same answer as an unknown one.
  - The backend checks the right on every call and filters every live event: only servers the account can see, no log lines or backups without admin, no whitelist or bans for helpers. The UI only hides.
  - A live stream belongs to one session and ends with it: on a sign out, when the session is ended elsewhere, and when another sign in replaces it. One that is still open in another tab hears `ended`.
  - A name only goes into a command when it fits `isServerName` (`playerName.ts`), also one the server gave: on an offline server someone can be called `@a`.
  - A role change or removal ends that account's open live streams and sessions at once. A hand over does not, both can still do everything.
  - Nobody can remove their own account or change its role, or touch the owner's, so the owner always remains.
- Discord (decided 2026-12-27): one bot, so one token, for the whole install. Each MC server is tied to one guild or none, several can share one. The bot routes `/whitelist` by the guild it was typed in.

## Operational decisions

- Backups: local disk only, stored on the VPS, downloadable via the dashboard. No off-site/S3 storage, consistent with the self-hosted/privacy-first stance. Backup flow stops the server, copies the world, restarts it (Phase 1), and asks first when players are online (right away or after a countdown in the game chat, as restart and stop do); no live/hot-backup mode yet. World data is on a host bind mount (see Deployment), so the backend copies files directly rather than through the MC container. While one is written the server carries `backingUp` (admins only): no second backup, no removal. Each server keeps its newest backups, 10 unless its settings say otherwise (1 to 100). Older ones are deleted only once a new one is written. A backup by hand spares the old ones (`backupsAfter` in `src/backups.ts`): it takes the place of another by hand from the last day, else one older backup goes, never the last one older than a day, so one more than chosen can stay. So pressing the button again and again does not get around the password that deleting needs, and a planned backup that is new or runs at other times asks for it too (`plansBackups` in `src/schedule.ts`). The first backup after someone chose to keep fewer deletes all that are over.
- Resource limits: per-server memory/CPU caps are Phase 1, not deferred. Needed as soon as more than one server shares the VPS. Wizard/dashboard warns if the sum of configured per-server caps exceeds host RAM, so an admin can't silently overcommit the box. Changing a cap recreates that server's container (see Multi-server), so it applies on the next start, not live.
- Crash handling: auto-restart by default, toggleable per server in the dashboard. Some servers may want crashes left alone rather than restart-looped. MC containers run with Docker `restart: "no"`; the backend is the sole restart authority so Docker's own restart policy can't fight the logic. The backend distinguishes an admin-initiated stop from an unexpected exit (via the same scoped Docker control path) so auto-restart doesn't fight a deliberate stop.
- Secrets at rest: the encryption key is generated at install into a permission-restricted `.env` (gitignored), not typed by the admin. Each server's RCON password is generated when the server is created. RCON passwords and the Discord bot token (entered in the wizard) are stored encrypted in SQLite with the key from `.env`, so a DB leak alone doesn't expose them.
- Security (decided 2026-12-27, each has its goal):
  - Sessions are random tokens, stored hashed in SQLite, no JWT: each can be ended at once. Cookies are HttpOnly, Secure and SameSite. A password change ends all other sessions.
  - Everyone sees and ends their own sessions (contract: `sessions` in `src/api/types.ts`). Browser and system are parsed from the User-Agent at sign in (`shared/device.ts` has the rules) and stored as short text beside the address. Last used is written at most once a minute. The ids the browser gets are not the tokens or their hashes.
  - A password set by an admin or with the reset script ends all sessions of that account.
  - A session ends by itself after 14 days without use, and 30 days after its sign in.
  - Sign in: slower after wrong tries, per account and per address. An unknown name and a wrong password get the same answer in the same time. Very common passwords are refused from a list that ships with Specula.
  - Dangerous actions ask for the password again after 10 minutes, the backend decides: removing a server, making, changing or removing an admin, changing the Discord token, downloading or deleting backups, keeping fewer of them, changing when they run. Handing over ownership asks every time and checks the password in that request. Wrong tries slow down as at the sign in. A download gets an address that works once and only shortly.
  - Every page sends a strict Content-Security-Policy. Every change has a CSRF check, WebSocket and SSE check the origin. Uploads and the map can never run code as Specula.
  - Every change by a person lands in the activity log, without passwords or tokens.
  - Containers run without root and extra rights. Each Minecraft server has its own network. RCON and the socket proxy never get a public port.
- Accounts: created, changed and removed by admins only, no public self-registration. Names are 3 to 32 of a to z, digits, `.`, `-` and `_`, so none looks like another one, unique ignoring case and fixed after creation. Passwords have 10 to 200 characters, and at least 8 without the account's name in them. Roles: see Multi-server. Password recovery is a CLI script run against the backend container (e.g. `docker compose exec backend npm run reset-password <user>`), not an email flow, since there's no SMTP assumption.
- Live map: one BlueMap instance per server (separate container each), not a shared map view. BlueMap is NOT published on its own host port; it's reachable only via the backend, which forward-auths each request against the account's role on that server and live-map feature toggle. So a server's map can't be hit directly by users without access, and it works the same in proxy and no-proxy modes.
- Status/player-count detection: RCON polling (`list` command), not the separate Minecraft query protocol. A container reporting "running" isn't the same as the MC server being ready: status flips to online, and the "started" Discord notification fires, only once RCON actually connects.
- Skin cache: downloaded Mojang skins are cached to disk (e.g. `data/skin-cache/`) and refreshed weekly, not re-fetched on every page load.
- Player faces: the browser gets them only from Specula (`face` in `src/api/types.ts`). The backend cuts the 8 by 8 face plus the hat layer out of the cached skin, and answers 404 when there is none or Mojang lookups are off. The app then shows one of its own drawn default faces (`frontend/src/faces.ts`), because Mojang's texture files may not be shipped in this repo.

## First-run setup (decided)

Guided web wizard, not a hand-edited `.env` file. Matches "anyone without knowledge can do it." The Discord step shows/explains the bot's required invite-link permission scope (e.g. Manage Channels, for the auto-created status/notification channels) before asking for the token, not just a bare token field.

The wizard starts with a one-time setup code that the backend prints into its log at every start until the setup is done (decided 2026-12-27), or whoever opens a fresh install first would own it. The setup is done once an admin is in the database, and nothing else counts, such as a session that ended. Nothing of the setup is sent before it (contract: `setupAccess` and `sendSetupCode` in `src/api/types.ts`, page: `components/SetupCode.tsx`). The code: eight characters from a cryptographic source without ones that are easily confused, a new one at each start that ends the old one (a recreated container has lost its log), stored only as a hash, compared in constant time. Attempts are limited per address and in total, a right one is remembered by a cookie, and code and cookie are gone after the setup.

Boundary between install-time and the browser wizard:
- Host-side, in `.env`/compose before first boot (can't be done from a browser): the host port range for servers, proxy mode (`COMPOSE_PROFILES`/`DOMAIN`), the public address used in Discord links, and generated secrets. Ships with a sane default (no proxy) so a default install boots without hand-editing.
- Browser wizard (first boot, works once): the owner's account; the first server (name, type, version, memory); Discord bot token (can be skipped and set later on a server's Discord page, where its guild is picked too); and per-server runtime config, feature toggles, display names, crash auto-restart, third-party/telemetry toggles, plus version/type/resource caps (which apply via the backend's recreate path, see Multi-server).

## Discord bot (decided)

- Token and state (contract: `discord`, `setDiscordToken` in `src/api/types.ts`): the backend gives the token only to the bot, never to a browser, and the bot logs in again when it changes. The bot reports its state, name, application id and guilds, the backend keeps the last ones and calls it offline when it stops reporting. A guild is saved for a server only while the bot is in it. After the token is removed the servers keep their Discord settings.
- Process: runs as its own docker-compose service/process, not in-process with the Fastify backend; talks to the backend over its internal API only, never by writing the SQLite file directly, so SQLite stays single-writer.
- Whitelist flow (decided 2026-12-27, replaces `/whitelist <username>`; page: `frontend/src/screens/Join.tsx`, contract: `invite` and `requestJoin` in `src/api/types.ts`):
  1. A player types `/whitelist` in Discord, no arguments. The guild decides the server, with several the bot offers a choice.
  2. The bot sends Discord user id, user name and server to the backend over the internal API and gets a link back. It answers with an ephemeral reply only that player sees, and says not to pass the link on: whoever has it can use it.
  3. The link is `<public address>/join/<token>`. The token is random (at least 128 bits) and stored only as a hash, with Discord id, server and expiry beside it. The Discord id is never in the link, or anyone could sign up as someone else by editing it.
  4. It lives 5 minutes and works once. A new `/whitelist` ends the player's older link for that server, moving the server to another Discord server ends all of its links.
  5. The page needs no login. It shows server and Discord name, asks for the Minecraft name and an optional note (200 characters), and counts down. The countdown is only for show, the backend checks token, expiry, name and note again on send, and that /whitelist is still on for the server. An admin can give it per server a background (picture, GIF or video up to 20 MB, checked by content, no svg), the form centred or at the side, and own texts in German and English, plain text where `{server}` and `{name}` are filled in. Empty texts are Specula's own, the note question can be off, and errors, countdown and the expired page always stay Specula's. Players get the background without its file name (contract: `ServerSettings.join`, `Invite.page`, `uploadBackground`).
  6. Opening the page must not use the link up, since chat apps fetch links for previews. Only a request that went through does, a refused name leaves it open. An unknown token gets the same answer as an expired one. Both endpoints are rate limited, and the page is served with `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.
  7. The backend looks the name up at Mojang (if that is on) and stores the UUID. One open request per Discord user and server, the newest counts. A name already on the whitelist is refused.
  8. The request shows in the dashboard. Accept or decline, and the bot tells the player by direct message, or not at all if they block those. On accept the Discord id and name stay with the player, so moderators and admins can copy the name later. Helpers do not get them.
  - Note and names are written by strangers: always render them as text.
- Channel setup: bot auto-creates whatever Discord channels/category it needs (status voice channel, notification channel) when a server is registered to a guild; admin doesn't manually create channels or paste IDs.
- Status notifications: bot posts server crashed / backup finished / started / stopped events to a channel in that server's guild (per-server guild mapping, see Multi-server above).
- Live status display: a voice channel's name is renamed on a poll timer (e.g. every 5-10 min) to show online/offline and player count (e.g. "🟢 survival: 5/20"), one such channel per server in that server's guild. Polled rather than event-driven because Discord rate-limits channel renames to 2 per 10 minutes.

## Customization & extensibility (decided)

- Feature toggles: each server can have individual features (e.g. whitelist flow, live map) enabled/disabled in its config; the dashboard only shows what's turned on for that server.
- Dashboard layout: widgets/panels are rearrangeable/addable, not a single fixed layout.

## Architecture seams to apply from the start

- Map provider (BlueMap, replaces the old repo's unused Dynmap) behind a small adapter, swappable later.
- MC server control (RCON + Docker via the socket-proxy) behind a service abstraction, not scattered call sites. The recreate-from-template logic lives here too, so the whitelist of mutable fields has one enforcement point.
- Player identity: whitelist/ban/player records keyed by Mojang UUID, not username, since usernames change.
- File manager (phase 2) must validate/scope paths server-side, path traversal is a real risk once it ships.
