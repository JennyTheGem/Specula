import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { StartError } from "./config.ts";
import { copyBeforeUpdate } from "./ownCopies.ts";

export type Db = Database.Database;

// Append only: a shipped entry never changes, its position is the schema version. Times are ms since 1970.
export const migrations = [
  // Accounts and what hangs on them. The main owner is one row and never a flag, so two are impossible, and its account cannot be removed.
  // servers.id is never used again, so a removed server keeps its row. hash holds the scrypt settings too. ownPassword: nobody else knows it.
  // octet_length: length and GLOB stop at a zero byte.
  `
  CREATE TABLE accounts (
    id TEXT NOT NULL PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(name) BETWEEN 3 AND 32 AND octet_length(name) = length(name) AND name NOT GLOB '*[^A-Za-z0-9._-]*'),
    hash TEXT NOT NULL,
    admin INTEGER NOT NULL CHECK (admin IN (0, 1)),
    ownPassword INTEGER NOT NULL CHECK (ownPassword IN (0, 1)),
    createdAt INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE owner (
    id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
    account TEXT NOT NULL REFERENCES accounts (id) ON DELETE RESTRICT
  ) STRICT;

  CREATE TABLE servers (
    id TEXT NOT NULL PRIMARY KEY CHECK (id <> ''),
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    version TEXT NOT NULL,
    memory INTEGER NOT NULL CHECK (memory > 0),
    createdAt INTEGER NOT NULL,
    removedAt INTEGER
  ) STRICT;

  CREATE TABLE roles (
    account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('moderator', 'helper')),
    PRIMARY KEY (account, server)
  ) STRICT;
  CREATE INDEX rolesByServer ON roles (server);

  CREATE TABLE sessions (
    id TEXT NOT NULL PRIMARY KEY,
    tokenHash BLOB NOT NULL UNIQUE CHECK (length(tokenHash) = 32),
    account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    signedInAt INTEGER NOT NULL,
    usedAt INTEGER NOT NULL,
    confirmedAt INTEGER NOT NULL,
    address TEXT NOT NULL,
    browser TEXT,
    system TEXT
  ) STRICT;
  CREATE INDEX sessionsByAccount ON sessions (account);

  CREATE TABLE knownBrowsers (
    tokenHash BLOB NOT NULL CHECK (length(tokenHash) = 32),
    account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    signedInAt INTEGER NOT NULL,
    PRIMARY KEY (tokenHash, account)
  ) STRICT;
  CREATE INDEX knownBrowsersByAccount ON knownBrowsers (account);
  `,
  // Everything that secretBox.ts locks is in here and nowhere else, so that cli/forget-secrets.ts finds it all.
  `
  CREATE TABLE secrets (
    purpose TEXT NOT NULL PRIMARY KEY,
    sealed BLOB NOT NULL
  ) STRICT;
  `,
  // Who did what, see activity.ts. account is null when nobody signed in did it, name then holds the word for it. Names are text and stay when the account or the server goes.
  // AUTOINCREMENT: a page asks for what is older than an id, so none may come back.
  `
  CREATE TABLE activity (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    account TEXT,
    name TEXT NOT NULL,
    server TEXT,
    serverName TEXT,
    details TEXT NOT NULL
  ) STRICT;
  CREATE INDEX activityByTime ON activity (at);
  CREATE INDEX activityByPerson ON activity (name);
  CREATE INDEX activityByServer ON activity (server) WHERE server IS NOT NULL;
  `,
  // An admin's own name in Minecraft as Mojang writes it, and its UUID, always both. Gone with the admin role.
  `
  ALTER TABLE accounts ADD COLUMN minecraftName TEXT COLLATE NOCASE CHECK (length(minecraftName) BETWEEN 3 AND 16 AND octet_length(minecraftName) = length(minecraftName) AND minecraftName NOT GLOB '*[^A-Za-z0-9_]*');
  ALTER TABLE accounts ADD COLUMN minecraftUuid TEXT CHECK ((minecraftUuid IS NULL) = (minecraftName IS NULL) AND length(minecraftUuid) = 36);
  CREATE UNIQUE INDEX accountsByMinecraftName ON accounts (minecraftName);
  CREATE UNIQUE INDEX accountsByMinecraftUuid ON accounts (minecraftUuid);
  `,
  // How many wrong passwords an entry stands for, null for every other kind and for older entries. touched means nothing, see add in activity.ts.
  `
  ALTER TABLE activity ADD COLUMN count INTEGER;
  ALTER TABLE activity ADD COLUMN touched INTEGER NOT NULL DEFAULT 0;
  `,
  // People are found by their id now, without an index: the list of all people reads every row anyway, and with one a failed sign in would write more for a name that exists.
  "DROP INDEX activityByPerson",
  // Only there until the setup is done: the hash of the code in the log, and the browsers that typed it.
  `
  CREATE TABLE setupCode (
    id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
    hash BLOB NOT NULL CHECK (length(hash) = 32)
  ) STRICT;

  CREATE TABLE setupBrowsers (
    tokenHash BLOB NOT NULL PRIMARY KEY CHECK (length(tokenHash) = 32),
    acceptedAt INTEGER NOT NULL
  ) STRICT;
  `,
  // Who accepted Minecraft's terms for this install, and when. The name is text and stays when the account goes.
  `
  CREATE TABLE eula (
    id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
    account TEXT NOT NULL,
    name TEXT NOT NULL,
    acceptedAt INTEGER NOT NULL
  ) STRICT;
  `,
  // Two-factor sign in, see auth/twoFactor.ts. A row in twoFactor means on, whether or not its secret is still there. lastStep: the code that counted last.
  // The secrets lie in secrets under a purpose with the account's id. The triggers delete them with their row, also when it goes with the account or the session.
  `
  CREATE TABLE twoFactor (
    account TEXT NOT NULL PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
    lastStep INTEGER NOT NULL
  ) STRICT;
  CREATE TRIGGER twoFactorGone AFTER DELETE ON twoFactor BEGIN DELETE FROM secrets WHERE purpose = 'twoFactor ' || old.account; END;

  CREATE TABLE recoveryCodes (
    account TEXT NOT NULL REFERENCES twoFactor (account) ON DELETE CASCADE,
    hash BLOB NOT NULL CHECK (length(hash) = 32),
    PRIMARY KEY (account, hash)
  ) STRICT;

  CREATE TABLE twoFactorSetups (
    account TEXT NOT NULL PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
    session TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    startedAt INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX twoFactorSetupsBySession ON twoFactorSetups (session);
  CREATE TRIGGER twoFactorSetupGone AFTER DELETE ON twoFactorSetups BEGIN DELETE FROM secrets WHERE purpose = 'twoFactorSetup ' || old.account; END;

  CREATE TABLE tickets (
    tokenHash BLOB NOT NULL PRIMARY KEY CHECK (length(tokenHash) = 32),
    account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    passwordHash TEXT NOT NULL,
    endsAt INTEGER NOT NULL,
    wrong INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX ticketsByAccount ON tickets (account);
  `,
  // There as long as there is a token, and gone with it, also when cli/forget-secrets.ts deletes that. What Discord knows the bot as is null until it was online once, guilds is a list as JSON.
  `
  CREATE TABLE bot (
    id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
    token TEXT NOT NULL DEFAULT 'botToken' CHECK (token = 'botToken') REFERENCES secrets (purpose) ON DELETE CASCADE,
    tokenSetAt INTEGER NOT NULL,
    name TEXT,
    applicationId TEXT,
    guilds TEXT NOT NULL DEFAULT '[]'
  ) STRICT;
  INSERT INTO bot (id, tokenSetAt)
    SELECT 1, coalesce((SELECT max(at) FROM activity WHERE kind = 'discordTokenSet'), unixepoch() * 1000) FROM secrets WHERE purpose = 'botToken';
  `,
  // Exactly what the type adds to Minecraft, from the table in shared/minecraftVersions.ts when the server was made. No newer table changes it.
  // Both are null for Vanilla. For another type no loader means that its version was never in the table: it needs another one before it can start.
  `
  ALTER TABLE servers ADD COLUMN loader TEXT CHECK (loader <> '');
  ALTER TABLE servers ADD COLUMN installer TEXT CHECK (installer <> '');
  UPDATE servers SET loader = known.loader, installer = known.installer
    FROM (
      SELECT 'Fabric' AS type, '26.4.1' AS version, '0.20.1' AS loader, '2.0.1' AS installer
      UNION ALL VALUES
        ('Fabric', '1.21.11', '0.20.1', '2.0.1'),
        ('Fabric', '1.20.1', '0.20.1', '2.0.1'),
        ('NeoForge', '1.21.11', '21.11.48', NULL),
        ('NeoForge', '1.20.1', '47.1.106', NULL),
        ('Forge', '1.21.11', '61.2.7', NULL),
        ('Forge', '1.20.1', '47.4.32', NULL)
    ) AS known
    WHERE servers.type = known.type AND servers.version = known.version;
  `,
  // A server can have admins of its own. SQLite cannot change a CHECK, so the table is built new.
  `
  CREATE TABLE newRoles (
    account TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('admin', 'moderator', 'helper')),
    PRIMARY KEY (account, server)
  ) STRICT;
  INSERT INTO newRoles (account, server, role) SELECT account, server, role FROM roles ORDER BY rowid;
  DROP TABLE roles;
  ALTER TABLE newRoles RENAME TO roles;
  CREATE INDEX rolesByServer ON roles (server);
  `,
  // Other owners below the main one. In the row of the account, so that the check can see admin: an owner without it is impossible, and taking admin away alone fails.
  "ALTER TABLE accounts ADD COLUMN coOwner INTEGER NOT NULL DEFAULT 0 CHECK (coOwner = 0 OR (coOwner = 1 AND admin = 1))",
  // What people set for a server, a row for each section that was ever saved, see settings.ts. A removed server keeps its row in servers, but not these.
  `
  CREATE TABLE settings (
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    section TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (server, section)
  ) STRICT;
  CREATE TRIGGER settingsGone AFTER UPDATE OF removedAt ON servers WHEN new.removedAt IS NOT NULL BEGIN DELETE FROM settings WHERE server = new.id; END;
  `,
  // The channels the Discord bot made itself, see bot/channels.ts: it deletes only what is in here. They stay when the token goes, and count again with a token of the same application. server is null for a category.
  `
  CREATE TABLE botChannels (
    id TEXT NOT NULL PRIMARY KEY,
    application TEXT NOT NULL,
    guild TEXT NOT NULL,
    server TEXT REFERENCES servers (id),
    kind TEXT NOT NULL CHECK (kind IN ('category', 'log', 'status') AND (kind = 'category') = (server IS NULL))
  ) STRICT;
  CREATE UNIQUE INDEX botChannelsByPlace ON botChannels (application, guild, kind, coalesce(server, ''));
  `,
  // The Docker helper makes none with less, see LEAST_MEMORY in shared/newServer.ts.
  "UPDATE servers SET memory = 2 WHERE memory < 2",
  // Where players reach it, stored so that it never changes by itself. Null: from before, newServer.ts gives it one at the next start.
  `
  ALTER TABLE servers ADD COLUMN port INTEGER CHECK (port BETWEEN 1024 AND 65535);
  CREATE UNIQUE INDEX serversByPort ON servers (port) WHERE removedAt IS NULL;
  `,
  // shouldRun: someone wants it to run, written before Docker is asked, so a server comes back when Specula or the machine ended meanwhile. The rest is how it is as far as Specula knows, see Server in shared/server.ts. stateSince is null for one that never ran.
  `
  ALTER TABLE servers ADD COLUMN shouldRun INTEGER NOT NULL DEFAULT 0 CHECK (shouldRun IN (0, 1));
  ALTER TABLE servers ADD COLUMN state TEXT NOT NULL DEFAULT 'offline' CHECK (state IN ('online', 'starting', 'stopping', 'offline', 'crashed'));
  ALTER TABLE servers ADD COLUMN stateSince INTEGER;
  ALTER TABLE servers ADD COLUMN trouble TEXT;
  `,
  // { game, version } of its last start as JSON, so the pages know which saved settings wait for the next one. Null while it stands still.
  `
  ALTER TABLE servers ADD COLUMN ranWith TEXT;
  `,
  // The calls to others that an admin switched off, see shared/calls.ts. Without a row one is on.
  "CREATE TABLE callsOff (call TEXT NOT NULL PRIMARY KEY) STRICT",
  // Whose skin Specula wants, see skins.ts. neededAt: when it was needed last. nextAt: when Mojang is asked next, 0 at once. The faces lie in files named after the UUID.
  `
  CREATE TABLE skins (
    uuid TEXT NOT NULL PRIMARY KEY CHECK (length(uuid) = 36),
    neededAt INTEGER NOT NULL,
    nextAt INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  INSERT INTO skins (uuid, neededAt) SELECT minecraftUuid, unixepoch() * 1000 FROM accounts WHERE minecraftUuid IS NOT NULL;
  `,
  // The saved commands of a console, in the order they were made. A removed server loses them, see forgetServer.ts.
  `
  CREATE TABLE commands (
    id TEXT NOT NULL PRIMARY KEY,
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    command TEXT NOT NULL
  ) STRICT;
  CREATE INDEX commandsByServer ON commands (server);
  `,
  // The links to the sign-up page, see joinLinks.ts. One from Discord has the Discord server it was made in, the person and an end, one a person for each server.
  `
  CREATE TABLE joinLinks (
    tokenHash BLOB NOT NULL PRIMARY KEY CHECK (length(tokenHash) = 32),
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    guild TEXT,
    discordId TEXT,
    discordName TEXT,
    createdAt INTEGER NOT NULL,
    until INTEGER,
    CHECK ((guild IS NULL) = (discordId IS NULL) AND (discordName IS NULL) = (discordId IS NULL) AND (discordId IS NULL OR until IS NOT NULL))
  ) STRICT;
  CREATE UNIQUE INDEX joinLinksByPerson ON joinLinks (server, discordId);
  `,
  // used: how often a link went through. The open requests to join, one a person from Discord for each server. AUTOINCREMENT: an answer to one that is gone must never reach another.
  `
  ALTER TABLE joinLinks ADD COLUMN used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0);
  CREATE TABLE joinRequests (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    uuid TEXT NOT NULL,
    name TEXT NOT NULL,
    discordId TEXT,
    discordName TEXT,
    note TEXT,
    at INTEGER NOT NULL,
    CHECK ((discordName IS NULL) = (discordId IS NULL))
  ) STRICT;
  CREATE UNIQUE INDEX joinRequestsByPerson ON joinRequests (server, discordId);
  `,
  // Who is on the whitelist of a server, as in its own file. name can be any text a mod wrote there. A removed server loses them, see forgetServer.ts.
  `
  CREATE TABLE whitelist (
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    uuid TEXT NOT NULL CHECK (length(uuid) = 36),
    name TEXT NOT NULL COLLATE NOCASE,
    PRIMARY KEY (server, uuid)
  ) STRICT;
  CREATE INDEX whitelistByName ON whitelist (name);
  CREATE INDEX whitelistByPlayer ON whitelist (uuid);
  `,
  // Who plays right now as JSON, see whoPlays.ts. Null while the server stands still and until it said so after a start.
  "ALTER TABLE servers ADD COLUMN online TEXT",
  // Every player who was seen on a server, with their last name there, see whoPlays.ts. lastSeen is right to the minute. A removed server loses them, see forgetServer.ts.
  `
  CREATE TABLE seenPlayers (
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    uuid TEXT NOT NULL CHECK (length(uuid) = 36),
    name TEXT NOT NULL,
    firstSeen INTEGER NOT NULL,
    lastSeen INTEGER NOT NULL,
    PRIMARY KEY (server, uuid)
  ) STRICT;
  CREATE INDEX seenPlayersByFirst ON seenPlayers (server, firstSeen);
  `,
  // Who in Discord is behind a player whose request was accepted. name is what the player was called then. A removed server loses them, see forgetServer.ts.
  `
  CREATE TABLE discordNames (
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    uuid TEXT NOT NULL,
    name TEXT NOT NULL,
    discordId TEXT NOT NULL,
    discordName TEXT NOT NULL,
    PRIMARY KEY (server, uuid)
  ) STRICT;
  `,
  // When someone from Discord was last declined, they wait after it. A removed server loses them, see forgetServer.ts.
  `
  CREATE TABLE declines (
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    discordId TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (server, discordId)
  ) STRICT;
  `,
  // Links the team makes, maker is the account. uses: how many it lets through, null for any number. And what became of a request from one: its page has a token of its own, accepted is null while it is open.
  `
  ALTER TABLE joinLinks ADD COLUMN id TEXT;
  ALTER TABLE joinLinks ADD COLUMN name TEXT;
  ALTER TABLE joinLinks ADD COLUMN uses INTEGER CHECK (uses > 0);
  ALTER TABLE joinLinks ADD COLUMN note TEXT CHECK (note IN ('off', 'optional', 'required'));
  ALTER TABLE joinLinks ADD COLUMN maker TEXT REFERENCES accounts (id) ON DELETE CASCADE
    CHECK ((maker IS NULL) = (discordId IS NOT NULL) AND (id IS NULL) = (maker IS NULL) AND (name IS NULL) = (maker IS NULL) AND (note IS NULL) = (maker IS NULL) AND (uses IS NULL OR (maker IS NOT NULL AND until IS NOT NULL)));
  CREATE UNIQUE INDEX joinLinksById ON joinLinks (id);
  CREATE INDEX joinLinksByMaker ON joinLinks (maker);
  CREATE TABLE joinAnswers (
    tokenHash BLOB NOT NULL PRIMARY KEY CHECK (length(tokenHash) = 32),
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    request INTEGER UNIQUE,
    uuid TEXT NOT NULL,
    name TEXT NOT NULL,
    accepted INTEGER CHECK (accepted IN (0, 1)),
    at INTEGER NOT NULL
  ) STRICT;
  `,
  // The Minecraft name someone typed after /whitelist, null for none.
  "ALTER TABLE joinLinks ADD COLUMN player TEXT",
  // Who is banned on a server, as in its own file: created and expires are its times. until is Specula's own end of a ban, null for one that stays. discord is what became of the ban there.
  // banTries: a ban that is on its way. One that is still here later broke off or was refused, and is taken back.
  `
  CREATE TABLE bans (
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    uuid TEXT NOT NULL CHECK (length(uuid) = 36),
    name TEXT NOT NULL COLLATE NOCASE,
    reason TEXT,
    source TEXT NOT NULL,
    created INTEGER,
    expires INTEGER,
    until INTEGER,
    discord TEXT CHECK (discord IN ('waiting', 'done', 'failed')),
    PRIMARY KEY (server, uuid)
  ) STRICT;
  CREATE INDEX bansByName ON bans (name);
  CREATE INDEX bansByPlayer ON bans (uuid);
  CREATE TABLE banTries (
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    uuid TEXT NOT NULL,
    reason TEXT NOT NULL,
    PRIMARY KEY (server, uuid)
  ) STRICT;
  `,
  // The language of their Discord, for what the bot writes to whoever asked.
  `
  ALTER TABLE joinLinks ADD COLUMN language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'de'));
  ALTER TABLE joinRequests ADD COLUMN language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'de'));
  `,
  // What the bot still has to write to whoever asked, one a person for each server, see bot/messages.ts. AUTOINCREMENT: what the bot says of one that is gone must never reach another. A removed server loses them, see forgetServer.ts.
  `
  CREATE TABLE playerMessages (
    id INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    discordId TEXT NOT NULL,
    uuid TEXT NOT NULL,
    name TEXT NOT NULL,
    accepted INTEGER NOT NULL CHECK (accepted IN (0, 1)),
    language TEXT NOT NULL CHECK (language IN ('en', 'de')),
    askAgain INTEGER CHECK (askAgain IS NULL OR accepted = 0),
    at INTEGER NOT NULL,
    UNIQUE (server, discordId)
  ) STRICT;
  `,
  // Who is operator in the game, see operators.ts. The name is the one in the game's file, which can be any text.
  `
  CREATE TABLE operators (
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    uuid TEXT NOT NULL CHECK (length(uuid) = 36),
    name TEXT NOT NULL COLLATE NOCASE,
    PRIMARY KEY (server, uuid)
  ) STRICT;
  CREATE INDEX operatorsByName ON operators (name);
  CREATE INDEX operatorsByPlayer ON operators (uuid);
  `,
  // Whether a link of the team lets in at once.
  "ALTER TABLE joinLinks ADD COLUMN direct INTEGER NOT NULL DEFAULT 0 CHECK (direct = 0 OR (direct = 1 AND maker IS NOT NULL))",
  // restartAfterCrash: its switch. crashTries: how many new tries began since it crashed. nextTryAt: when the next one is due, null while none is waited for.
  `
  ALTER TABLE servers ADD COLUMN restartAfterCrash INTEGER NOT NULL DEFAULT 1 CHECK (restartAfterCrash IN (0, 1));
  ALTER TABLE servers ADD COLUMN crashTries INTEGER NOT NULL DEFAULT 0 CHECK (crashTries >= 0);
  ALTER TABLE servers ADD COLUMN nextTryAt INTEGER;
  `,
  // One row for each file in data/backups, see backups.ts. lastBackup is the highest number a server ever gave. type and version: what it ran, null when nobody knows. found: nobody here wrote it, the file was just there, so it is never deleted by itself. inDoubt: it may be broken. leftOut: links, pipes and what could not be read.
  `
  ALTER TABLE servers ADD COLUMN lastBackup INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE backups (
    server TEXT NOT NULL REFERENCES servers (id),
    number INTEGER NOT NULL CHECK (number > 0),
    at INTEGER NOT NULL,
    bytes INTEGER NOT NULL CHECK (bytes >= 0),
    automatic INTEGER NOT NULL DEFAULT 0 CHECK (automatic IN (0, 1)),
    type TEXT,
    version TEXT CHECK ((version IS NULL) = (type IS NULL)),
    found INTEGER NOT NULL DEFAULT 0 CHECK (found IN (0, 1)),
    inDoubt INTEGER NOT NULL DEFAULT 0 CHECK (inDoubt IN (0, 1)),
    leftOut INTEGER NOT NULL DEFAULT 0 CHECK (leftOut >= 0),
    PRIMARY KEY (server, number)
  ) STRICT;
  `,
  // Maintenance of each server, see maintenance.ts. players: uuid and name of each, as JSON. ruledAt: when who may join last changed.
  `
  CREATE TABLE maintenance (
    server TEXT PRIMARY KEY REFERENCES servers (id) ON DELETE CASCADE,
    since INTEGER,
    ruledAt INTEGER,
    message TEXT NOT NULL,
    players TEXT NOT NULL,
    holds INTEGER NOT NULL CHECK (holds = 1 OR (holds = 0 AND since IS NULL))
  ) STRICT;
  `,
  // cpu: whole cores, null for no limit. What runs by now was made with the memory that is saved and without a limit.
  `
  ALTER TABLE servers ADD COLUMN cpu INTEGER CHECK (cpu > 0);
  UPDATE servers SET ranWith = json_set(ranWith, '$.memory', memory, '$.cpu', cpu) WHERE ranWith IS NOT NULL;
  `,
  // When people play, see playHours.ts: the most players at once in the whole hour that began at this time. Null: the server did not run in it.
  `
  CREATE TABLE playHours (
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    at INTEGER NOT NULL,
    players INTEGER CHECK (players >= 0),
    PRIMARY KEY (server, at)
  ) STRICT;
  `,
  // Whether it stops when the disk is nearly full.
  "ALTER TABLE servers ADD COLUMN stopOnLowDisk INTEGER NOT NULL DEFAULT 1 CHECK (stopOnLowDisk IN (0, 1))",
  // When each player was there, see visits.ts. since is their joinedAt, until is right to the minute while they play. What is over for long is only in the sums: how many visits that were, and how long they played. A removed server loses them, see forgetServer.ts.
  `
  CREATE TABLE visits (
    server TEXT NOT NULL REFERENCES servers (id) ON DELETE CASCADE,
    uuid TEXT NOT NULL,
    since INTEGER NOT NULL,
    until INTEGER NOT NULL CHECK (until >= since),
    PRIMARY KEY (server, uuid, since)
  ) STRICT;
  ALTER TABLE seenPlayers ADD COLUMN oldVisits INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE seenPlayers ADD COLUMN oldPlaytime INTEGER NOT NULL DEFAULT 0;
  `,
  // The id of the player an entry is about, null for every other one and for those of before. It never leaves with the log.
  `
  ALTER TABLE activity ADD COLUMN player TEXT;
  CREATE INDEX activityByKind ON activity (server, kind) WHERE server IS NOT NULL;
  `,
  // Whom a name means, see playerPage.ts. nameBefore is what they were called before name, null when that is not known.
  `
  ALTER TABLE seenPlayers ADD COLUMN nameBefore TEXT;
  CREATE INDEX seenPlayersByNameBefore ON seenPlayers (server, nameBefore COLLATE NOCASE) WHERE nameBefore IS NOT NULL;
  CREATE INDEX seenPlayersByName ON seenPlayers (server, name COLLATE NOCASE);
  CREATE INDEX discordNamesByName ON discordNames (server, name COLLATE NOCASE);
  CREATE INDEX activityByPlayerName ON activity (server, (details ->> '$.player') COLLATE NOCASE) WHERE player IS NOT NULL;
  `,
];

/** Only the user it runs as may read it. SQLite gives -wal and -shm the rights of the file, but a crash can have left older ones. Means something on Linux only. */
function lockFile(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  closeSync(openSync(file, "a", 0o600));
  for (const each of [file, `${file}-wal`, `${file}-shm`]) if (existsSync(each)) chmodSync(each, 0o600);
}

/** Before an update it makes a copy, and without one it throws a StartError and changes nothing. Tests give other steps and another disk. */
export function openDb(file: string, steps = migrations, look?: Parameters<typeof copyBeforeUpdate>[2]): Db {
  if (file !== ":memory:") lockFile(file);
  return ready(new Database(file), (db) => {
    configure(db);
    const version = db.pragma("user_version", { simple: true }) as number;
    if (file !== ":memory:" && version < steps.length) copyBeforeUpdate(db, version, look);
    migrate(db, steps);
  });
}

/** For commands on the machine: opens a database that is there and at exactly this version. It never creates or migrates one. */
export function openExisting(file: string): Db {
  if (!existsSync(file)) throw new StartError(`There is no database at ${file}. DATA_DIR in .env names its folder, and Specula makes one at its first start.`);
  return ready(new Database(file, { fileMustExist: true }), (db) => {
    if (db.pragma("user_version", { simple: true }) !== migrations.length) throw new StartError("The database was made by another version of Specula. Start this version once, then try again.");
    configure(db);
  });
}

function configure(db: Db) {
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  // A power cut must not bring back an ended session, and a deleted hash must not stay in the file.
  db.pragma("synchronous = FULL");
  db.pragma("secure_delete = ON");
}

function ready(db: Db, work: (db: Db) => void) {
  try {
    work(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

const madeOf = (db: Db) => JSON.stringify(db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name").raw().all());
/** Whether it has exactly what the steps make. A trigger that someone hid in it could open again what a command just closed. */
export function isAsMade(db: Db) {
  const own = new Database(":memory:");
  try {
    migrate(own, migrations);
    return madeOf(own) === madeOf(db);
  } finally {
    own.close();
  }
}

/** Runs the steps that are new, all or none. Foreign keys are off meanwhile, or building a table new would delete every row that points to it. So a step deletes such rows itself: one that points to nothing afterwards undoes everything. */
export function migrate(db: Db, steps: string[]) {
  const version = db.pragma("user_version", { simple: true }) as number;
  if (version > steps.length) throw new Error(`Database is at version ${version}, this Specula only knows ${steps.length}. Update Specula.`);
  if (version === steps.length) return;
  // Inside a transaction it would do nothing.
  db.pragma("foreign_keys = OFF");
  try {
    db.transaction(() => {
      for (const sql of steps.slice(version)) db.exec(sql);
      const [lost] = db.pragma("foreign_key_check") as { table: string; parent: string }[];
      if (lost) throw new Error(`The update of the database failed: a row of ${lost.table} points to ${lost.parent}, but to nothing there.`);
      db.pragma(`user_version = ${steps.length}`);
    })();
  } finally {
    db.pragma("foreign_keys = ON");
  }
}
