// Small, explicit data-access functions for settings, jobs, tracks and playlists.
// Each function runs one clear SQL statement (or one transaction).
// Database rows use snake_case; the objects we return use camelCase.

function nowIsoString() {
  return new Date().toISOString();
}

// ---------------------------------------------------------------------------
// Settings (key/value strings)
// ---------------------------------------------------------------------------

export function createSettingsRepository(database) {
  const selectStatement = database.prepare('SELECT value FROM settings WHERE key = ?');
  const upsertStatement = database.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );

  return {
    get(key, defaultValue) {
      const row = selectStatement.get(key);
      if (row === undefined) {
        return defaultValue;
      }
      return row.value;
    },
    set(key, value) {
      upsertStatement.run(key, String(value));
    },
  };
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

function jobFromRow(row) {
  return {
    id: row.id,
    url: row.url,
    status: row.status,
    progress: row.progress,
    error: row.error,
    options: JSON.parse(row.options_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createJobsRepository(database) {
  const insertStatement = database.prepare(`
    INSERT INTO jobs (id, url, status, progress, error, options_json, created_at, updated_at)
    VALUES (@id, @url, @status, 0, NULL, @optionsJson, @now, @now)
  `);
  const selectByIdStatement = database.prepare('SELECT * FROM jobs WHERE id = ?');
  const selectAllStatement = database.prepare('SELECT * FROM jobs ORDER BY created_at ASC');
  const selectByStatusStatement = database.prepare(
    'SELECT * FROM jobs WHERE status = ? ORDER BY created_at ASC',
  );
  const updateStatusStatement = database.prepare(`
    UPDATE jobs SET status = @status, progress = @progress, error = @error, updated_at = @now
    WHERE id = @id
  `);
  // "Clear finished" removes jobs that need no more attention. Failed jobs stay
  // (they can be retried) until the user dismisses them one by one.
  const deleteFinishedStatement = database.prepare(
    "DELETE FROM jobs WHERE status IN ('done', 'cancelled')",
  );
  const deleteByIdStatement = database.prepare('DELETE FROM jobs WHERE id = ?');

  return {
    insert({ id, url, status, options }) {
      insertStatement.run({ id, url, status, optionsJson: JSON.stringify(options), now: nowIsoString() });
    },
    findById(id) {
      const row = selectByIdStatement.get(id);
      if (row === undefined) {
        return null;
      }
      return jobFromRow(row);
    },
    listAll() {
      return selectAllStatement.all().map(jobFromRow);
    },
    listByStatus(status) {
      return selectByStatusStatement.all(status).map(jobFromRow);
    },
    updateStatus(id, { status, progress, error }) {
      updateStatusStatement.run({ id, status, progress, error: error ?? null, now: nowIsoString() });
    },
    /** Returns the number of jobs deleted. */
    deleteFinished() {
      const result = deleteFinishedStatement.run();
      return result.changes;
    },
    deleteById(id) {
      deleteByIdStatement.run(id);
    },
  };
}

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------

function trackFromRow(row) {
  return {
    id: row.id,
    title: row.title,
    artist: row.artist,
    durationSec: row.duration_sec,
    filePath: row.file_path,
    artPath: row.art_path,
    sha256: row.file_sha256,
    size: row.file_size,
    sourceUrl: row.source_url,
    addedAt: row.added_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

export function createTracksRepository(database) {
  const selectByIdStatement = database.prepare('SELECT * FROM tracks WHERE id = ?');
  const selectActiveStatement = database.prepare(
    'SELECT * FROM tracks WHERE deleted_at IS NULL ORDER BY added_at DESC',
  );
  // The phone's manifest needs deleted tracks too, so it can remove its copies.
  const selectAllStatement = database.prepare('SELECT * FROM tracks ORDER BY added_at DESC');
  // Re-downloading a previously deleted track brings it back (clears deleted_at).
  const upsertStatement = database.prepare(`
    INSERT INTO tracks (id, title, artist, duration_sec, file_path, art_path, file_sha256,
                        file_size, source_url, added_at, updated_at, deleted_at)
    VALUES (@id, @title, @artist, @durationSec, @filePath, @artPath, @sha256,
            @size, @sourceUrl, @now, @now, NULL)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title, artist = excluded.artist, duration_sec = excluded.duration_sec,
      file_path = excluded.file_path, art_path = excluded.art_path,
      file_sha256 = excluded.file_sha256, file_size = excluded.file_size,
      source_url = excluded.source_url, added_at = excluded.added_at,
      updated_at = excluded.updated_at, deleted_at = NULL
  `);

  // After a tag edit the file content changes, so the hash and size change too.
  // updated_at moves forward so the phone notices the change during sync.
  const updateTagsStatement = database.prepare(`
    UPDATE tracks SET title = @title, artist = @artist, file_sha256 = @sha256,
                      file_size = @size, updated_at = @now
    WHERE id = @id
  `);
  const softDeleteStatement = database.prepare(
    'UPDATE tracks SET deleted_at = @now, updated_at = @now WHERE id = @id',
  );
  const totalsStatement = database.prepare(`
    SELECT COUNT(*) AS track_count, COALESCE(SUM(file_size), 0) AS total_bytes
    FROM tracks WHERE deleted_at IS NULL
  `);

  return {
    findById(id) {
      const row = selectByIdStatement.get(id);
      if (row === undefined) {
        return null;
      }
      return trackFromRow(row);
    },
    listActive() {
      return selectActiveStatement.all().map(trackFromRow);
    },
    /** Every track, including soft-deleted ones (deletedAt is set on those). */
    listAll() {
      return selectAllStatement.all().map(trackFromRow);
    },
    upsert(track) {
      upsertStatement.run({ ...track, now: nowIsoString() });
    },
    updateTags(id, { title, artist, sha256, size }) {
      updateTagsStatement.run({ id, title, artist, sha256, size, now: nowIsoString() });
    },
    softDelete(id) {
      softDeleteStatement.run({ id, now: nowIsoString() });
    },
    /** Returns { trackCount, totalBytes } for tracks that are not deleted. */
    getTotals() {
      const row = totalsStatement.get();
      return { trackCount: row.track_count, totalBytes: row.total_bytes };
    },
  };
}

// ---------------------------------------------------------------------------
// Playlists
// ---------------------------------------------------------------------------
//
// A playlist's songs are stored as rows (playlist_id, track_id, position).
// Every change to the song list (add, remove, reorder) is done the same simple
// way: the caller computes the new list of track IDs, and replaceTrackIds()
// rewrites all rows for that playlist in one transaction. Playlists are small,
// so this is fast, and it keeps positions always 0, 1, 2, ... without gaps.

function playlistFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    origin: row.origin,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

export function createPlaylistsRepository(database) {
  const insertStatement = database.prepare(`
    INSERT INTO playlists (id, name, origin, created_at, updated_at, deleted_at)
    VALUES (@id, @name, @origin, @now, @now, NULL)
  `);
  const selectByIdStatement = database.prepare('SELECT * FROM playlists WHERE id = ?');
  const selectActiveStatement = database.prepare(
    'SELECT * FROM playlists WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE ASC',
  );
  const renameStatement = database.prepare(
    'UPDATE playlists SET name = @name, updated_at = @now WHERE id = @id',
  );
  const softDeleteStatement = database.prepare(
    'UPDATE playlists SET deleted_at = @now, updated_at = @now WHERE id = @id',
  );
  const touchStatement = database.prepare('UPDATE playlists SET updated_at = @now WHERE id = @id');
  // The phone's manifest needs deleted playlists too.
  const selectAllStatement = database.prepare('SELECT * FROM playlists ORDER BY name COLLATE NOCASE ASC');
  // Used when the phone's newer version of a playlist wins (see lan/phone-changes.js).
  // It can also bring back a playlist that was deleted on the desktop.
  const applyPhoneVersionStatement = database.prepare(`
    UPDATE playlists SET name = @name, deleted_at = NULL, updated_at = @now WHERE id = @id
  `);

  // Deleted tracks are left out of a playlist's song list.
  const selectTrackIdsStatement = database.prepare(`
    SELECT playlist_tracks.track_id
    FROM playlist_tracks
    JOIN tracks ON tracks.id = playlist_tracks.track_id
    WHERE playlist_tracks.playlist_id = ? AND tracks.deleted_at IS NULL
    ORDER BY playlist_tracks.position ASC
  `);
  const deleteTrackRowsStatement = database.prepare('DELETE FROM playlist_tracks WHERE playlist_id = ?');
  const insertTrackRowStatement = database.prepare(
    'INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)',
  );
  const selectPlaylistIdsContainingTrackStatement = database.prepare(
    'SELECT DISTINCT playlist_id FROM playlist_tracks WHERE track_id = ?',
  );

  const replaceTrackIdsTransaction = database.transaction((playlistId, trackIds) => {
    deleteTrackRowsStatement.run(playlistId);
    trackIds.forEach((trackId, position) => {
      insertTrackRowStatement.run(playlistId, trackId, position);
    });
    touchStatement.run({ id: playlistId, now: nowIsoString() });
  });

  const applyPhoneVersionTransaction = database.transaction((playlistId, name, trackIds) => {
    replaceTrackIdsTransaction(playlistId, trackIds);
    applyPhoneVersionStatement.run({ id: playlistId, name, now: nowIsoString() });
  });

  return {
    create({ id, name, origin }) {
      insertStatement.run({ id, name, origin, now: nowIsoString() });
    },
    findById(id) {
      const row = selectByIdStatement.get(id);
      if (row === undefined) {
        return null;
      }
      return playlistFromRow(row);
    },
    listActive() {
      return selectActiveStatement.all().map(playlistFromRow);
    },
    /** Every playlist, including soft-deleted ones. */
    listAll() {
      return selectAllStatement.all().map(playlistFromRow);
    },
    /**
     * Replaces a playlist's name and songs with the phone's version, in one
     * transaction, and clears deleted_at.
     */
    applyPhoneVersion(id, { name, trackIds }) {
      applyPhoneVersionTransaction(id, name, trackIds);
    },
    rename(id, name) {
      renameStatement.run({ id, name, now: nowIsoString() });
    },
    softDelete(id) {
      softDeleteStatement.run({ id, now: nowIsoString() });
    },
    /** Track IDs in playlist order, without deleted tracks. */
    listTrackIds(playlistId) {
      const rows = selectTrackIdsStatement.all(playlistId);
      return rows.map((row) => row.track_id);
    },
    replaceTrackIds(playlistId, trackIds) {
      replaceTrackIdsTransaction(playlistId, trackIds);
    },
    /** IDs of every playlist (deleted ones too) that has a row for this track. */
    listPlaylistIdsContainingTrack(trackId) {
      const rows = selectPlaylistIdsContainingTrackStatement.all(trackId);
      return rows.map((row) => row.playlist_id);
    },
  };
}

// ---------------------------------------------------------------------------
// Devices (paired phones)
// ---------------------------------------------------------------------------
//
// Only a SHA-256 hash of each device key is stored (key_hash). The key itself is
// shown to the phone once, during pairing, and never kept on the desktop.

function deviceFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    keyHash: row.key_hash,
    pairedAt: row.paired_at,
    lastSeenAt: row.last_seen_at,
  };
}

export function createDevicesRepository(database) {
  const insertStatement = database.prepare(`
    INSERT INTO devices (id, name, key_hash, paired_at, last_seen_at)
    VALUES (@id, @name, @keyHash, @now, @now)
  `);
  const selectByIdStatement = database.prepare('SELECT * FROM devices WHERE id = ?');
  const selectByKeyHashStatement = database.prepare('SELECT * FROM devices WHERE key_hash = ?');
  const selectAllStatement = database.prepare('SELECT * FROM devices ORDER BY paired_at DESC');
  const updateLastSeenStatement = database.prepare('UPDATE devices SET last_seen_at = @now WHERE id = @id');
  const deleteStatement = database.prepare('DELETE FROM devices WHERE id = ?');

  return {
    insert({ id, name, keyHash }) {
      insertStatement.run({ id, name, keyHash, now: nowIsoString() });
    },
    findById(id) {
      const row = selectByIdStatement.get(id);
      if (row === undefined) {
        return null;
      }
      return deviceFromRow(row);
    },
    findByKeyHash(keyHash) {
      const row = selectByKeyHashStatement.get(keyHash);
      if (row === undefined) {
        return null;
      }
      return deviceFromRow(row);
    },
    listAll() {
      return selectAllStatement.all().map(deviceFromRow);
    },
    updateLastSeen(id) {
      updateLastSeenStatement.run({ id, now: nowIsoString() });
    },
    /** Unpairing: the device's key stops working at once. Returns true if a row was deleted. */
    deleteById(id) {
      const result = deleteStatement.run(id);
      return result.changes > 0;
    },
  };
}

// ---------------------------------------------------------------------------
// Play events (sent by the phone; used by Radio in later phases)
// ---------------------------------------------------------------------------

export function createPlayEventsRepository(database) {
  const insertStatement = database.prepare(`
    INSERT INTO play_events (track_id, event, at, device_id) VALUES (@trackId, @event, @at, @deviceId)
  `);
  const countStatement = database.prepare('SELECT COUNT(*) AS event_count FROM play_events');

  const insertManyTransaction = database.transaction((events, deviceId) => {
    for (const playEvent of events) {
      insertStatement.run({ trackId: playEvent.trackId, event: playEvent.event, at: playEvent.at, deviceId });
    }
  });

  return {
    /** events: [{ trackId, event, at }]. All are stored, or none. */
    insertMany(events, deviceId) {
      insertManyTransaction(events, deviceId);
    },
    count() {
      return countStatement.get().event_count;
    },
  };
}
