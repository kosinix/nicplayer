// The pairing link and its QR code.
//
// The phone scans: https://kosinix.github.io/nicplayer/?host=<lan-ip>:<port>&t=<token>
// The PWA reads host and t, calls POST http://<host>/pair, stores the key, and
// removes the query string from its address bar.
//
// QR library: qrcode-generator 2.0.4 (MIT, no dependencies). The SVG it makes is
// shown as an <img> with a data: URL (the page's CSP allows data: images).

import qrcode from 'qrcode-generator';

/**
 * @param {string} pwaUrl   e.g. https://kosinix.github.io/nicplayer/
 * @param {string} hostAndPort  e.g. 192.168.68.104:8787
 * @param {string} token
 */
export function buildPairingUrl(pwaUrl, hostAndPort, token) {
  const url = new URL(pwaUrl);
  url.searchParams.set('host', hostAndPort);
  url.searchParams.set('t', token);
  return url.toString();
}

/** Returns the QR code for `text` as a "data:image/svg+xml;base64,..." URL. */
export function buildQrCodeDataUrl(text) {
  // Type number 0 = choose the smallest size that fits. Error correction "M"
  // (15%) is plenty for a code shown on a screen.
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  // margin 4 = the quiet zone the QR standard asks for, in cells.
  const svgText = code.createSvgTag({ cellSize: 6, margin: 4 });
  const base64Svg = Buffer.from(svgText, 'utf8').toString('base64');
  return `data:image/svg+xml;base64,${base64Svg}`;
}
