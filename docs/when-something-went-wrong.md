# When something went wrong

Delete nothing yet. Find your case below, and run the commands in your Specula folder.

## Specula does not start, or data is gone

First read why. With Docker:

```bash
docker compose logs backend
```

Without Docker, read what Specula printed where you started it. A full disk, a folder it may not write to or a wrong key needs no old copy: do what the message says.

Is the database broken, or is data missing? Put a copy back. Specula keeps copies of its database in `data/own-backups/`: up to 7 daily ones, and `specula-before-update.db` from before the last update, for 30 days. The dates in the names are in UTC.

Whatever changed after the copy is lost, such as new accounts, settings and servers you added. Your worlds stay as they are, also that of such a server: it lies in `data/servers/`.

With Docker, stop Specula and list the copies, newest first:

```bash
docker compose stop backend
docker compose run --rm backend npm run restore-own
```

Then put one back and start again:

```bash
docker compose run --rm backend npm run restore-own <file>
npm run docker
```

Without Docker, stop Specula, run these two and start it again:

```bash
npm run restore-own
npm run restore-own <file>
```

`<file>` is a name from the list, such as `specula-2027-01-02.db`, or the path of a copy. In Docker a path means one inside the container, where your data is at `/data`.

Before it changes anything, the command shows the admins of that day, and only a typed `yes` goes on. People you removed since are back, and the old passwords work again. Two-factor is as it was that day: whoever turned it on since has to do that again, and recovery codes used since work once more.

It keeps the database you have now and tells you where. Delete that file once all is well, it holds password hashes too. In Docker, with the path it told you:

```bash
docker compose exec backend rm <path>
```

A broken one can have more files beside it, with `-wal`, `-shm` or `-journal` at the end of the same name. They belong to it, so delete them too.

Afterwards everyone has to sign in again and old links are dead. No Minecraft server starts by itself, and one that still runs is stopped.

Whitelist, bans, operators and maintenance stay as they are today. A server you removed since is back too. Its lists come from the files in its folder, so look through the whitelist before you start it.

If the database you have now is gone or too broken to read, the whitelist of the copy goes into the game. Changes to the whitelist, bans and operators since that day may be lost then. The command says so before it asks.

Is `data/own-backups/` gone too? Put your copy from the other machine into that folder first. On Linux with `DATA_FOLDER` the file has to belong to user 10001, as the folder does.

A copy holds the bot token and the RCON passwords locked with the `SECRET_KEY` in `.env`, so keep the same `.env`. If it is lost, see "Go on without the old `SECRET_KEY`" in [docker.md](docker.md#stop-update-look), or run `npm run forget-secrets` without Docker.

## The whole machine was put back

A snapshot of your VPS brings back old sessions and links, also ones you had ended. End them all. Specula can keep running.

With Docker:

```bash
docker compose exec backend npm run end-sessions
```

Without Docker:

```bash
npm run end-sessions
```

Everyone has to sign in again. Join links and links from Discord stop working, and open pages are signed out within about 5 seconds.

Accounts, passwords and roles are now those of the snapshot. People you removed since then are back, so look through **Account**, then **Accounts**.

## Someone broke in

Go in this order.

1. Take Specula off the net. In your provider's firewall close every port but SSH. Without a proxy you still open Specula through an [SSH tunnel](docker.md#open-it-from-somewhere-else). With your own HTTPS proxy, let your own address through on its port.

2. Sign everyone out.

   ```bash
   docker compose exec backend npm run end-sessions
   ```

   Without Docker: `npm run end-sessions`.

   Does it say that someone changed the database itself? Then put a copy from before the break-in back, as above, and go on here.

3. Give the main owner a new password. The command prints one and turns two-factor off. Sign in and choose your own. Turn two-factor on again after step 6.

   ```bash
   docker compose exec backend npm run reset-password <name>
   ```

   Without Docker: `npm run reset-password <name>`.

   Is someone else the main owner now? First make your own account the main owner again, then give it the new password. The account has to be an admin for all servers.

   ```bash
   docker compose exec backend npm run set-owner <name>
   ```

   Without Docker: `npm run set-owner <name>`.

4. Remove every account you don't know, under **Account**, then **Accounts**. Take operator away from players you don't know, on the **Players** page of each server. **Activity** shows what was done.

5. Get a new bot token: in the Discord Developer Portal open your app, then **Bot**, then **Reset Token**. Don't enter it in Specula yet, the next step deletes the stored one.

6. Make new keys. Delete the lines `SECRET_KEY` and `BOT_SECRET` from `.env`, then:

   ```bash
   npm run make-key
   docker compose stop backend
   docker compose run --rm backend npm run forget-secrets
   npm run docker
   ```

   Without Docker, stop Specula, run `npm run make-key` and `npm run forget-secrets`, and start it again.

   Now enter the new bot token on the **Discord** page of a server. Whoever has two-factor on needs two recovery codes: one to sign in and one to set it up again. Without them an admin resets it under **Accounts**, and for an owner only the main owner can.

7. Use worlds from before that day. Take a backup that is older than the break-in. Specula cannot put a backup back yet, so you do that by hand.

Does someone have a copy of the disk? Then also run `reset-password` for every account, and everyone sets up two-factor again.

Was the machine itself taken over? Then only a new one is safe.

## Before anything happens

Copy `data/own-backups/` to another machine, and do it again from time to time. With Docker this puts the folder next to your Specula folder, ready to be copied away:

```bash
docker compose cp backend:/data/own-backups ..
```

Without Docker the folder is `data/own-backups/` in your Specula folder.

Keep a copy of `.env` somewhere else, never in the same place. Together they open the bot token and the RCON passwords. The copies also hold your password hashes, so treat them like a password.

These copies hold no worlds. World backups lie in `data/backups/`, copy those away too.

If you use two-factor, keep your recovery codes where you find them without Specula.
