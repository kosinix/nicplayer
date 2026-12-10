// Parses an HTTP "Range" request header for a single byte range.
//
// The <audio> element asks for ranges such as "bytes=0-" (start playing) or
// "bytes=1048576-" (the user dragged the seek bar). Supporting this is what makes
// seeking work. Phase 3's LAN server will need the same logic for the phone.
//
// Supported forms (RFC 9110, section 14.1.2):
//   bytes=500-999   bytes 500 to 999, inclusive
//   bytes=500-      from byte 500 to the end
//   bytes=-500      the last 500 bytes
// Several ranges in one header ("bytes=0-1,5-9") are not supported: the caller
// then sends the whole file, which the RFC allows.

const SINGLE_RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/;

/**
 * @param {string | null} rangeHeader  the header value, or null when absent
 * @param {number} fileSize            in bytes
 * @returns one of:
 *   { type: 'none' }                       no usable Range header: send the whole file (200)
 *   { type: 'range', start, end }          send bytes start..end inclusive (206)
 *   { type: 'unsatisfiable' }              the range is outside the file (416)
 */
export function parseByteRange(rangeHeader, fileSize) {
  if (rangeHeader === null || rangeHeader === undefined) {
    return { type: 'none' };
  }

  const trimmedHeader = rangeHeader.trim();
  const match = SINGLE_RANGE_PATTERN.exec(trimmedHeader);
  if (match === null) {
    // Multiple ranges, another unit, or garbage: ignore it and send everything.
    return { type: 'none' };
  }

  const startText = match[1];
  const endText = match[2];

  if (startText === '' && endText === '') {
    // "bytes=-" is meaningless.
    return { type: 'none' };
  }

  if (fileSize === 0) {
    return { type: 'unsatisfiable' };
  }

  const lastByteIndex = fileSize - 1;

  // "bytes=-500": the last 500 bytes.
  if (startText === '') {
    const suffixLength = Number(endText);
    if (suffixLength === 0) {
      return { type: 'unsatisfiable' };
    }
    const start = Math.max(0, fileSize - suffixLength);
    return { type: 'range', start, end: lastByteIndex };
  }

  const start = Number(startText);
  if (start > lastByteIndex) {
    return { type: 'unsatisfiable' };
  }

  // "bytes=500-": to the end of the file.
  if (endText === '') {
    return { type: 'range', start, end: lastByteIndex };
  }

  // "bytes=500-999". An end past the file is clamped to the last byte.
  const requestedEnd = Number(endText);
  if (requestedEnd < start) {
    return { type: 'unsatisfiable' };
  }
  const end = Math.min(requestedEnd, lastByteIndex);
  return { type: 'range', start, end };
}
