// The phone's clock and the computer's clock can disagree by seconds or minutes.
// Playlist edits are compared by their updatedAt time (newer wins), so the phone
// corrects its own times by the difference it measured from the manifest's
// serverTime. Stored now; used by Phase 5's playlist sync.
//
// Pure functions, tested in tests/pwa/clock-offset.test.js.

/**
 * Estimates how far the computer's clock is ahead of the phone's.
 *
 * The server read its clock somewhere between when the request left and when the
 * answer arrived, so the middle of that window is the best guess.
 *
 * @param {string} serverTimeIso         manifest.serverTime
 * @param {number} requestStartedAtMs    Date.now() just before fetch()
 * @param {number} responseReceivedAtMs  Date.now() just after the answer arrived
 * @returns {number | null}  milliseconds to ADD to the phone's time (null if serverTime is unusable)
 */
export function measureClockOffset(serverTimeIso, requestStartedAtMs, responseReceivedAtMs) {
  const serverTimeMs = Date.parse(serverTimeIso);
  if (Number.isNaN(serverTimeMs)) {
    return null;
  }
  const roundTripMs = responseReceivedAtMs - requestStartedAtMs;
  const phoneTimeAtServerReadMs = requestStartedAtMs + roundTripMs / 2;
  return Math.round(serverTimeMs - phoneTimeAtServerReadMs);
}

/** The phone's current time expressed on the computer's clock, as an ISO string. */
export function correctedNowIso(clockOffsetMs, phoneNowMs = Date.now()) {
  let offsetMs = 0;
  if (typeof clockOffsetMs === 'number') {
    offsetMs = clockOffsetMs;
  }
  return new Date(phoneNowMs + offsetMs).toISOString();
}
