// A small promise wrapper around IndexedDB (no library).
//
// Stores:
//   settings       key -> value. Keys used so far:
//                    "pairing"        { host, deviceId, deviceKey, deviceName, pairedAt }
//                    "clockOffsetMs"  number (computer clock minus phone clock)
//                    "lastManifestAt" ISO time of the last successful GET /manifest
//                    "storagePersisted" boolean, the answer of navigator.storage.persist()
//                    "removeDeletedSongs" boolean (default true), "Remove songs deleted on the computer"
//                    "lastSyncAt"     ISO time of the last Sync now that finished without errors
//                    "playseshSkipLimit"   no longer used (was the computer's Playsesh skip limit)
//                    "playseshSkipRemoves" boolean (default true) from the computer's settings (manifest phoneSettings)
//                    "currentPlayseshId"   the Playsesh new songs go into today, or null (see playsesh-records.js)
//   tracks         one record per song the computer has told us about (keyPath "id"):
//                    the manifest fields { id, title, artist, durationSec, sha256, size,
//                    hasArt, updatedAt, deletedAt } plus this phone's own fields:
//                    savedSha256 (null until the MP3 is in OPFS), savedArt (boolean),
//                    savedAt, liked, keepOffPhone, partialSha256 (see library-records.js)
//   pendingEvents  play/skip/complete/like events waiting to be sent (autoIncrement key);
//                    Sync now sends them with POST /events, then deletes them.
//   playlists      (version 2) one record per playlist (keyPath "id"), see playlist-records.js
//   playseshes     (version 3) automatic playlists of picked songs (keyPath "id"), see playsesh-records.js.
//                    Phone only: never sent to the computer.
//
// Versions:
//   1  Phase 4: settings, tracks, pendingEvents
//   2  Phase 5: + playlists
//   3  Playsesh: + playseshes
// createStores() only adds what is missing, so it upgrades from any older version.

const DATABASE_NAME = 'nicplayer';
const DATABASE_VERSION = 3;

export const STORE_SETTINGS = 'settings';
export const STORE_TRACKS = 'tracks';
export const STORE_PENDING_EVENTS = 'pendingEvents';
export const STORE_PLAYLISTS = 'playlists';
export const STORE_PLAYSESHES = 'playseshes';

let openDatabasePromise = null;

function createStores(database) {
  if (!database.objectStoreNames.contains(STORE_SETTINGS)) {
    database.createObjectStore(STORE_SETTINGS);
  }
  if (!database.objectStoreNames.contains(STORE_TRACKS)) {
    database.createObjectStore(STORE_TRACKS, { keyPath: 'id' });
  }
  if (!database.objectStoreNames.contains(STORE_PENDING_EVENTS)) {
    database.createObjectStore(STORE_PENDING_EVENTS, { autoIncrement: true });
  }
  if (!database.objectStoreNames.contains(STORE_PLAYLISTS)) {
    database.createObjectStore(STORE_PLAYLISTS, { keyPath: 'id' });
  }
  if (!database.objectStoreNames.contains(STORE_PLAYSESHES)) {
    database.createObjectStore(STORE_PLAYSESHES, { keyPath: 'id' });
  }
}

/** Opens the database once and reuses the connection. */
function openDatabase() {
  if (openDatabasePromise !== null) {
    return openDatabasePromise;
  }

  openDatabasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.addEventListener('upgradeneeded', () => {
      createStores(request.result);
    });
    request.addEventListener('success', () => {
      const database = request.result;
      // A newer copy of the app (opened in another tab after an update) wants to
      // upgrade the database: let it, instead of blocking it. This tab reloads.
      database.addEventListener('versionchange', () => {
        database.close();
        location.reload();
      });
      resolve(database);
    });
    request.addEventListener('error', () => {
      reject(new Error(`Could not open the phone's database: ${request.error?.message}`));
    });
    request.addEventListener('blocked', () => {
      reject(new Error('The database is in use by an older copy of the app. Close other nicplayer tabs and reload.'));
    });
  });
  return openDatabasePromise;
}

/** Turns an IDBRequest into a promise of its result. */
function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });
}

/** Resolves when a transaction has been written to disk. */
function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.addEventListener('complete', () => resolve());
    transaction.addEventListener('error', () => reject(transaction.error));
    transaction.addEventListener('abort', () => reject(transaction.error ?? new Error('The database write was cancelled.')));
  });
}

async function readOne(storeName, key) {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, 'readonly');
  const store = transaction.objectStore(storeName);
  return requestToPromise(store.get(key));
}

async function readAll(storeName) {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, 'readonly');
  const store = transaction.objectStore(storeName);
  return requestToPromise(store.getAll());
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/** Returns the stored value, or `fallback` when there is none. */
export async function getSetting(key, fallback = null) {
  const value = await readOne(STORE_SETTINGS, key);
  if (value === undefined) {
    return fallback;
  }
  return value;
}

export async function setSetting(key, value) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_SETTINGS, 'readwrite');
  transaction.objectStore(STORE_SETTINGS).put(value, key);
  await transactionDone(transaction);
}

export async function deleteSetting(key) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_SETTINGS, 'readwrite');
  transaction.objectStore(STORE_SETTINGS).delete(key);
  await transactionDone(transaction);
}

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------

export async function getAllTracks() {
  return readAll(STORE_TRACKS);
}

export async function getTrack(id) {
  const track = await readOne(STORE_TRACKS, id);
  if (track === undefined) {
    return null;
  }
  return track;
}

/** Writes several track records in one transaction (all or nothing). */
export async function putTracks(tracks) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_TRACKS, 'readwrite');
  const store = transaction.objectStore(STORE_TRACKS);
  for (const track of tracks) {
    store.put(track);
  }
  await transactionDone(transaction);
}

export async function putTrack(track) {
  await putTracks([track]);
}

/** Removes every track record (used when pairing with a different computer). */
export async function clearTracks() {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_TRACKS, 'readwrite');
  transaction.objectStore(STORE_TRACKS).clear();
  await transactionDone(transaction);
}

// ---------------------------------------------------------------------------
// Pending events
// ---------------------------------------------------------------------------

/** @param {{ trackId: string, event: 'play'|'skip'|'complete'|'like', at: string }} event */
export async function addPendingEvent(event) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_PENDING_EVENTS, 'readwrite');
  transaction.objectStore(STORE_PENDING_EVENTS).add(event);
  await transactionDone(transaction);
}

export async function countPendingEvents() {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_PENDING_EVENTS, 'readonly');
  return requestToPromise(transaction.objectStore(STORE_PENDING_EVENTS).count());
}

/**
 * The oldest pending events, at most `limit`, with their keys (to delete them
 * once the computer has them).
 * @returns {Promise<{ keys: number[], events: object[] }>}
 */
export async function readPendingEvents(limit) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_PENDING_EVENTS, 'readonly');
  const store = transaction.objectStore(STORE_PENDING_EVENTS);
  const [keys, events] = await Promise.all([
    requestToPromise(store.getAllKeys(null, limit)),
    requestToPromise(store.getAll(null, limit)),
  ]);
  return { keys, events };
}

/** Deletes the events the computer has accepted. */
export async function deletePendingEvents(keys) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_PENDING_EVENTS, 'readwrite');
  const store = transaction.objectStore(STORE_PENDING_EVENTS);
  for (const key of keys) {
    store.delete(key);
  }
  await transactionDone(transaction);
}

/** Removes every pending event (used when pairing with a different computer). */
export async function clearPendingEvents() {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_PENDING_EVENTS, 'readwrite');
  transaction.objectStore(STORE_PENDING_EVENTS).clear();
  await transactionDone(transaction);
}

// ---------------------------------------------------------------------------
// Playlists
// ---------------------------------------------------------------------------

export async function getAllPlaylists() {
  return readAll(STORE_PLAYLISTS);
}

export async function putPlaylist(playlist) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_PLAYLISTS, 'readwrite');
  transaction.objectStore(STORE_PLAYLISTS).put(playlist);
  await transactionDone(transaction);
}

/** Replaces every playlist with `playlists`, in one transaction (all or nothing). */
export async function replaceAllPlaylists(playlists) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_PLAYLISTS, 'readwrite');
  const store = transaction.objectStore(STORE_PLAYLISTS);
  store.clear();
  for (const playlist of playlists) {
    store.put(playlist);
  }
  await transactionDone(transaction);
}

// ---------------------------------------------------------------------------
// Playseshes
// ---------------------------------------------------------------------------

export async function getAllPlayseshes() {
  return readAll(STORE_PLAYSESHES);
}

export async function putPlaysesh(playsesh) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_PLAYSESHES, 'readwrite');
  transaction.objectStore(STORE_PLAYSESHES).put(playsesh);
  await transactionDone(transaction);
}

export async function deletePlaysesh(playseshId) {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_PLAYSESHES, 'readwrite');
  transaction.objectStore(STORE_PLAYSESHES).delete(playseshId);
  await transactionDone(transaction);
}

/** Removes every Playsesh (used when pairing with a different computer). */
export async function clearPlayseshes() {
  const database = await openDatabase();
  const transaction = database.transaction(STORE_PLAYSESHES, 'readwrite');
  transaction.objectStore(STORE_PLAYSESHES).clear();
  await transactionDone(transaction);
}
