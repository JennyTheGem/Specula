# Run Specula in Docker

This starts Specula from a clone of the repo. Ready images and HTTPS with one line come later.

Early state: the page, the accounts and the Docker helper run. The page cannot start Minecraft servers yet.

## What you need

- Docker 28.0.0 or newer, with Compose. On Windows and macOS that is Docker Desktop, on Linux Docker Engine.
- [Node](https://nodejs.org) 22.18 or newer, only for the start command.
- Git.

## Start

```bash
git clone https://github.com/JennyTheGem/Specula.git
cd Specula
npm run docker
```

You need no `npm ci`. The first start takes a few minutes. It makes the missing keys in `.env`, builds the image and starts everything. Keep a copy of `.env`: without its `SECRET_KEY` the stored tokens are lost.

PowerShell says that scripts are disabled? Use `npm.cmd run docker`.

Open http://localhost:8080. The page asks for a setup code. This command shows it:

```bash
docker compose logs backend
```

The last code counts. Every start makes a new one until the setup is done.

Specula takes the time zone of the computer it runs on, and `npm run docker` says which one that is. A rented server is often set to UTC. To have another zone, write it into `.env`, such as `TZ=Europe/Berlin`, and run `npm run docker` again. Without `TZ` in `.env` the zone comes from `npm run docker`: a `docker compose up` by hand goes back to UTC.

Port 8080 is taken? Set `PORT` in `.env` and run `npm run docker` again. The other settings are in `.env.example`. Copy the lines you want to change.

The Discord bot starts too. Without a token it only waits. With the one you type during the setup it signs in, makes its channels and, once `PUBLIC_URL` is set, answers /whitelist. The main owner can set or change the token later on the Discord page of a server.

You don't want the bot? Set this in `.env` and run `npm run docker` again:

```bash
DISCORD_BOT=0
```

Use a token for one bot at a time. If you start one with `npm run dev:bot`, turn this one off or give that one another token, or both answer.

## Try /whitelist on your own computer

With Docker Desktop you can try the command before you have a VPS. The bot needs its token for it, and a server in Specula has to be tied to your Discord server with /whitelist on. You set both on its Discord page.

1. Write this in `.env`. If you changed `PORT`, use that number:

   ```bash
   PUBLIC_URL=http://localhost:8080
   ```

2. Run `npm run docker`.
3. Open Specula at exactly this address. `http://127.0.0.1:8080` is refused then.
4. Type /whitelist in Discord, and open the link in a browser on this computer.

The links only open on this computer. A phone or a friend cannot use them.

## Stop, update, look

| What | Command |
| --- | --- |
| Stop | `docker compose stop` |
| Start again | `docker compose start` |
| Update | `git pull`, then `npm run docker` |
| See what runs | `docker compose ps` |
| Read the log | `docker compose logs backend` |
| Read the bot's log | `docker compose logs bot` |
| New password for an account | `docker compose exec backend npm run reset-password <name>` |
| Go on without the old `SECRET_KEY` | `docker compose stop backend`, then `docker compose run --rm backend npm run forget-secrets`, then `npm run docker` |
| Sign everyone out and end all links | `docker compose exec backend npm run end-sessions` |
| Put an old copy of the database back | `docker compose stop backend`, then `docker compose run --rm backend npm run restore-own` lists the copies, the same with `<file>` behind it puts one back, then `npm run docker` |

Specula does not start, or someone broke in? [When something went wrong](when-something-went-wrong.md) says what to do.

Changed something in `.env`? Run `npm run docker`. `docker compose restart`, or stop and start, keep the old values.

After a restart of the machine Specula starts by itself, unless you stopped it before.

## Where your worlds are

All data is in one Docker volume, `specula_data`: the database, `servers/` with one folder per Minecraft server, `backups/`, and `own-backups/` with the copies Specula makes of its own database.

**Docker Desktop:** leave `DATA_FOLDER` empty. The volume stays inside Docker, and Docker Desktop shows its files under Volumes. `docker compose down -v` deletes it with all worlds, backups and accounts.

**Linux:** set this in `.env` before the first start:

```bash
DATA_FOLDER=./data
```

Then your worlds are in `data/servers/`. Only root and Specula can open that folder. `docker compose down -v` leaves it as it is. If you change `DATA_FOLDER` later, Docker asks whether it may recreate the volume. Say no: a yes deletes what lies in it. Copy your data first.

`docker compose down` without `-v` deletes no data in both cases.

The folder belongs to user 10001. If Specula cannot write there, it stops, and `docker compose logs backend` has the command that repairs it.

### A disk of their own

A Minecraft server that writes without end can fill the disk your whole machine runs on. Specula stops its servers before that, but the only hard limit is a disk or partition of its own for the data. On Linux, before the first start:

1. Format it, for example with ext4, and mount it at `/mnt/specula`. Add it to `/etc/fstab` with the option `nofail`, so it is there again after a restart. Take at least 10 GB: a Minecraft server only starts with 2 GB free there, and with 3.5 GB when Docker first has to load its image.
2. Set a folder on it in `.env`:

   ```bash
   DATA_FOLDER=/mnt/specula/data
   ```

3. Run `npm run docker`.

Use a folder on the disk, as here, and not `/mnt/specula` itself. If the disk is missing after a restart, Docker finds no folder and Specula stays off. Mount the disk again before you run `npm run docker`, or it makes an empty folder in its place.

Specula then watches only this disk. Docker keeps its images and logs on the disk of your machine, so keep an eye on that one yourself.

With Docker Desktop Specula only sees the free space inside Docker's own disk, so look at the one of your computer yourself.

## Open it from somewhere else

Specula only answers on the machine it runs on. For a VPS, open a tunnel from your own computer:

```bash
ssh -L 8080:127.0.0.1:8080 you@example.org
```

As long as it is open, http://localhost:8080 on your computer is the Specula on the VPS.

If you already have a proxy with HTTPS on that machine, point it at `127.0.0.1:8080` and set `PUBLIC_URL` to its https address. It has to pass on `Host` and set `X-Forwarded-For` itself. Leave `TRUSTED_PROXY` empty, compose.yaml sets it. This is not for Docker Desktop: there `npm run docker` only takes a `PUBLIC_URL` of your own computer.

## What a mod can reach

Mods and plugins are code from strangers. Each Minecraft server has its own network and sees only its own folder. It runs without root and has no way to Docker. These things stay open to it:

- the internet
- what listens on all addresses of your machine, such as SSH or another game server
- the sign-in of someone who opens a game port in the browser, as long as you use Specula without HTTPS: cookies do not look at the port

With Docker Desktop every container can also call the computer it runs on, so a mod reaches more there:

- every program on your computer, even one that listens on 127.0.0.1 only, such as a database or a dev server. Give those a password or turn them off
- the sign-in page of Specula. It still needs a password, but Specula cannot tell the mod's calls from yours. By typing wrong passwords a mod can make you wait up to 5 minutes, again and again, in a browser you have not signed in with before. With a `PUBLIC_URL` for others it could also claim to call from any address, so `npm run docker` refuses such a one there (`docker compose up` by hand does not check). With one of your own computer, such as `http://localhost:8080`, Specula believes no such claim

Many VPS providers hand out data about the machine, sometimes with passwords, at an address every program can ask. Close it for containers, as root on the VPS:

```bash
iptables -I DOCKER-USER -d 169.254/16 -j DROP
```

The rule is gone after a restart. The package `iptables-persistent` on Debian and Ubuntu keeps it.

`ufw` does not stop ports that Docker opens, and Minecraft servers open theirs to everyone. If you need to close one, use your provider's firewall.
