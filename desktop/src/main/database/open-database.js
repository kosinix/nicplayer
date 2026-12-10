// Opens (and if needed creates) the SQLite library database.
// Uses better-sqlite3 13.x: its prebuilt binary uses Node-API, so it loads in
// Electron 45 without @electron/rebuild (verified).

import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

// Bump this and add a step in runMigrations() whenever the schema changes.
const CURRENT_SCHEMA_VERSION = 1;

// Schema from docs/handoff.md section 5.4. Timestamps are ISO 8601 UTC strings.
// Rows are soft-deleted (deleted_at) so the phone learns about deletions during sync.
const SCHEMA_VERSION_1 = `
  CREATE TABLE tracks (
    id            TEXT PRIMARY KEY,   -- YouTube video ID
    title         TEXT NOT NULL,
    artist        TEXT NOT NULL,
    duration_sec  INTEGER,
    file_path     TEXT NOT NULL,
    art_path      TEXT,
    file_sha256   TEXT NOT NULL,
    file_size     INTEGER NOT NULL,
    source_url    TEXT NOT NULL,
    added_at      TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    deleted_at    TEXT
  );

  CREATE TABLE playlists (
    id          TEXT PRIMARY KEY,     -- UUID
    name        TEXT NOT NULL,
    origin      TEXT NOT NULL CHECK (origin IN ('desktop', 'phone', 'radio')),
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    deleted_at  TEXT
  );

  CREATE TABLE playlist_tracks (
    playlist_id  TEXT NOT NULL REFERENCES playlists(id),
    track_id     TEXT NOT NULL REFERENCES tracks(id),
    position     INTEGER NOT NULL,
    PRIMARY KEY (playlist_id, position)
  );

  CREATE TABLE jobs (
    id            TEXT PRIMARY KEY,   -- UUID
    url           TEXT NOT NULL,
    status        TEXT NOT NULL,      -- waiting | downloading | converting | done | failed | cancelled
    progress      REAL NOT NULL DEFAULT 0,
    error         TEXT,
    options_json  TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );

  CREATE TABLE neighbors (
    track_id     TEXT NOT NULL,
    neighbor_id  TEXT NOT NULL,
    score        REAL NOT NULL,
    reasons      TEXT NOT NULL,       -- JSON array
    PRIMARY KEY (track_id, neighbor_id)
  );

  CREATE TABLE mix_cache (
    track_id          TEXT PRIMARY KEY,
    fetched_at        TEXT NOT NULL,
    related_ids_json  TEXT NOT NULL
  );

  CREATE TABLE play_events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id   TEXT NOT NULL,
    event      TEXT NOT NULL CHECK (event IN ('play', 'skip', 'complete', 'like')),
    at         TEXT NOT NULL,
    device_id  TEXT
  );

  CREATE TABLE devices (
    id            TEXT PRIMARY KEY,
    name          TEXT NOT NULL,
    key_hash      TEXT NOT NULL,
    paired_at     TEXT NOT NULL,
    last_seen_at  TEXT
  );

  CREATE TABLE settings (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL
  );
`;

function runMigrations(database) {
  const schemaVersion = database.pragma('user_version', { simple: true });

  if (schemaVersion > CURRENT_SCHEMA_VERSION) {
    throw new Error(
      `The library database is from a newer version of the app (schema ${schemaVersion}, ` +
        `this app knows up to ${CURRENT_SCHEMA_VERSION}).`,
    );
  }

  if (schemaVersion < 1) {
    const createVersion1 = database.transaction(() => {
      database.exec(SCHEMA_VERSION_1);
      database.pragma('user_version = 1');
    });
    createVersion1();
  }
}

export function openDatabase(databaseFilePath) {
  mkdirSync(path.dirname(databaseFilePath), { recursive: true });

  const database = new Database(databaseFilePath);
  // WAL keeps reads fast while the job queue writes.
  database.pragma('journal_mode = WAL');
  database.pragma('foreign_keys = ON');

  runMigrations(database);
  return database;
}
