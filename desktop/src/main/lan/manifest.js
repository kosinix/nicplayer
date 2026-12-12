// GET /manifest: everything the phone needs to decide what to download or delete.
//
// Shape (docs/handoff.md section 6.1):
// {
//   serverTime,
//   tracks:    [{ id, title, artist, durationSec, sha256, size, updatedAt, deletedAt }],
//   playlists: [{ id, name, origin, trackIds, updatedAt, deletedAt }],
//   neighbors: { [trackId]: [{ id, score, reasons }] },
//   phoneSettings: { playseshSkipRemoves }   settings made on the computer for the phone
// }
//
// Deleted tracks and playlists are included (deletedAt is set), so the phone
// learns about deletions. File paths are never sent: the phone asks for
// /tracks/<id>/audio and /tracks/<id>/art instead.

function manifestTrack(track) {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    durationSec: track.durationSec,
    sha256: track.sha256,
    size: track.size,
    // Tells the phone whether to ask for /tracks/<id>/art.
    hasArt: track.artPath !== null && track.artPath !== '',
    updatedAt: track.updatedAt,
    deletedAt: track.deletedAt,
  };
}

function manifestPlaylist(playlist, playlistsRepository) {
  let trackIds = [];
  // A deleted playlist's songs do not matter to the phone; it only removes it.
  if (playlist.deletedAt === null) {
    trackIds = playlistsRepository.listTrackIds(playlist.id);
  }
  return {
    id: playlist.id,
    name: playlist.name,
    origin: playlist.origin,
    trackIds,
    updatedAt: playlist.updatedAt,
    deletedAt: playlist.deletedAt,
  };
}

const NO_PHONE_SETTINGS = () => ({});

export function buildManifest({
  tracksRepository,
  playlistsRepository,
  getPhoneSettings = NO_PHONE_SETTINGS,
  now = () => new Date(),
}) {
  const tracks = tracksRepository.listAll().map(manifestTrack);
  const playlists = playlistsRepository
    .listAll()
    .map((playlist) => manifestPlaylist(playlist, playlistsRepository));

  return {
    // The phone can compare this with its own clock (for playlist timestamps).
    serverTime: now().toISOString(),
    tracks,
    playlists,
    // Radio data arrives in Phase 6.
    neighbors: {},
    phoneSettings: getPhoneSettings(),
  };
}
