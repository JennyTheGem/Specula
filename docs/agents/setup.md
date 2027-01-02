# Installing and first setup

The Docker stack, the proxy, `.env` and the setup wizard. The Minecraft containers and where the data lies: [servers.md](servers.md). `src/` is `frontend/src/` here, with `screens/`, `components/` and `api/` in it. `setup.ts` and `setupCode.ts` are in `backend/src/`.

## Installing

Goal: self-hosted equivalent of a paid MC server provider, not just a dashboard. Setup on a new VPS should be "stand up the Docker stack, done." No manual MC server install/config.

- `docker-compose` brings up the whole stack: dashboard (frontend+backend) and bot. The bot comes along by default, `DISCORD_BOT=0` in `.env` turns it off (decided 2027-01-02). One that is off or broken never keeps Specula from starting: `scripts/docker.mjs` starts it after the rest and does not wait for it. The backend creates the MC servers, the first one from the setup wizard.
- This Docker story is a dependency for the rest of Phase 1, not a separate phase. Server start/stop/RCON/console all assume the MC server is the Docker-managed one.
- Target host: VPS, not home/behind-router. No port-forwarding problem to design around.
- Reverse proxy/HTTPS is opt-in, not forced. The core compose file exposes Specula on a plain internal port (e.g. `127.0.0.1:8080`). A Caddy service for automatic HTTPS is included as an optional Compose profile, activated by setting `COMPOSE_PROFILES=proxy` plus a `DOMAIN` value in `.env` (no CLI flags to remember). `DOMAIN` is the only address anyone types: `PUBLIC_URL` and `TRUSTED_PROXY` follow from it. With an own proxy `PUBLIC_URL` is set instead. Users who already run their own reverse proxy on the VPS (Caddy, nginx, Traefik, common on a shared box) leave that profile unset and instead point their existing proxy at Specula's internal port; docs ship tested examples for Caddy and nginx.
- No passwords over plain HTTP (decided 2026-12-27, replaces "reachable over plain HTTP at the VPS's IP:port"): without a proxy Specula listens on `127.0.0.1` only, so the first setup goes through the Caddy profile, an own proxy or an SSH tunnel. Plain HTTP from outside is an explicit setting in `.env`, and the app then shows a warning. Proxy mode is chosen at install time in `.env` (`COMPOSE_PROFILES`), since a Compose profile can't be toggled from inside the running stack: the wizard's proxy question only tailors the guidance.
- In Docker the backend accepts calls from one address only: Caddy's, or that of the network's gateway, where an own proxy on the machine and an SSH tunnel arrive. Docker 28 is the oldest supported version, with an older one admins see a warning.
- Install and update are the same line, `docker run` of our own image with `install`: it writes `compose.yaml` for its version, makes missing keys in `.env` and never replaces one. Own changes go into `compose.override.yaml`. Images are built only by GitHub from a version tag. `compose.yaml` names foreign images with a digest and ours with the exact version, never `latest`.
- The time zone: `scripts/docker.mjs` gives every call of Compose the one of the computer as `TZ`. One in the environment or in `.env` wins, in this order, and one that is no time zone stops it before anything is made. Nothing of it is written into `.env`, so a `docker compose up` by hand goes back to UTC.
- A `PUBLIC_URL` of this computer (http with localhost, 127.x.x.x or [::1]) is for trying links: the backend then never believes a forwarded address, on any system. With Docker Desktop a container's call looks like one of this computer, which is the trusted proxy. So `scripts/docker.mjs` allows no other `PUBLIC_URL` there, and of these only localhost and 127.0.0.1 with the port Specula is published on: nothing else opens. `opensHere` in `config.ts` is the one rule for both.

## First-run setup (decided)

Guided web wizard, not a hand-edited `.env` file. Matches "anyone without knowledge can do it." The Discord step shows/explains the bot's required invite-link permission scope (e.g. Manage Channels, for the auto-created status/notification channels) before asking for the token, not just a bare token field.

The wizard starts with a one-time setup code that the backend prints into its log at every start until the setup is done (decided 2026-12-27), or whoever opens a fresh install first would own it. The setup is done once an admin is in the database, and nothing else counts, such as a session that ended. Nothing of the setup is sent before it (contract: `setupAccess` and `sendSetupCode` in `src/api/types.ts`, page: `components/SetupCode.tsx`). The code: eight characters from a cryptographic source without ones that are easily confused, a new one at each start that ends the old one (a recreated container has lost its log), stored only as a hash, compared in constant time. After five wrong ones only that address waits a minute, nobody else, or a stranger could keep the owner out. A right one is remembered by a cookie, and code and cookie are gone after the setup.

Boundary between install-time and the browser wizard:
- Host-side, in `.env`/compose before first boot (can't be done from a browser): the host port range for servers, proxy mode (`COMPOSE_PROFILES`/`DOMAIN`), the public address used in Discord links, and the keys, which the install line makes. Ships with a sane default (no proxy, reached through an SSH tunnel) so a default install boots without hand-editing.
- Browser wizard (first boot, works once): the owner's account; the first server (name, type, version, memory); Discord bot token (can be skipped and set later on a server's Discord page, which its settings lead to, where its guild is picked too); and per-server runtime config, feature toggles, display names, crash auto-restart, third-party toggles, plus version/type/resource caps (which apply via the backend's recreate path, see [servers.md](servers.md)).

The account it makes is the owner, how texts call it: [accounts.md](accounts.md), Roles. The rules for its name and password: there, Accounts.

In the backend:

- The setup (`setup.ts`, its code and cookie in `setupCode.ts`): `startSetup` prints a new code once the port is open, or none and clears the rest when there is an owner. Every browser that typed the code is accepted for a day, and the first one that finishes wins: `askSetupAgain` checks that in the transaction. Types and versions of a server are in `shared/newServer.ts`, for the sample too.
