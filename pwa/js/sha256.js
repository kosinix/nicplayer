// SHA-256 as lowercase hex, the same format the desktop puts in the manifest.
// Uses the Web Crypto API, which exists in secure pages (https, localhost) and in Node.

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const digestBytes = new Uint8Array(digest);
  let hex = '';
  for (const byte of digestBytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}
