// Copy of desktop/src/renderer/js/icons.js with a few phone-only icons added.
// Inline SVG icons (stroke style, 24x24 grid), built with DOM calls.
// Each icon is a list of [elementName, attributes]. Icons with "filled: true"
// are drawn with fill instead of stroke (play, pause).

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

const ICONS = {
  download: { shapes: [['path', { d: 'M12 3v12' }], ['path', { d: 'm7 10 5 5 5-5' }], ['path', { d: 'M5 21h14' }]] },
  library: {
    shapes: [
      ['rect', { x: 3, y: 3, width: 7, height: 7, rx: 1 }],
      ['rect', { x: 14, y: 3, width: 7, height: 7, rx: 1 }],
      ['rect', { x: 3, y: 14, width: 7, height: 7, rx: 1 }],
      ['rect', { x: 14, y: 14, width: 7, height: 7, rx: 1 }],
    ],
  },
  playlists: { shapes: [['path', { d: 'M3 6h12M3 12h12M3 18h8' }], ['circle', { cx: 18, cy: 17, r: 3 }], ['path', { d: 'M21 17V5' }]] },
  phone: { shapes: [['rect', { x: 7, y: 2, width: 10, height: 20, rx: 2 }], ['path', { d: 'M11 18h2' }]] },
  settings: {
    shapes: [
      ['circle', { cx: 12, cy: 12, r: 3 }],
      ['path', { d: 'M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z' }],
    ],
  },
  music: { shapes: [['path', { d: 'M9 18V5l12-2v13' }], ['circle', { cx: 6, cy: 18, r: 3 }], ['circle', { cx: 18, cy: 16, r: 3 }]] },
  link: {
    shapes: [
      ['path', { d: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7' }],
      ['path', { d: 'M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7' }],
    ],
  },
  search: { shapes: [['circle', { cx: 11, cy: 11, r: 7 }], ['path', { d: 'm20 20-3.5-3.5' }]] },
  play: { filled: true, shapes: [['path', { d: 'M7 4v16l13-8z' }]] },
  pause: { filled: true, shapes: [['rect', { x: 6, y: 4, width: 4, height: 16, rx: 1 }], ['rect', { x: 14, y: 4, width: 4, height: 16, rx: 1 }]] },
  next: { filled: true, shapes: [['path', { d: 'M5 4v16l11-8z' }], ['rect', { x: 17, y: 4, width: 2.5, height: 16, rx: 1 }]] },
  previous: { filled: true, shapes: [['path', { d: 'M19 4v16L8 12z' }], ['rect', { x: 4.5, y: 4, width: 2.5, height: 16, rx: 1 }]] },
  shuffle: {
    shapes: [
      ['path', { d: 'M16 3h5v5' }], ['path', { d: 'M4 20 21 3' }],
      ['path', { d: 'M21 16v5h-5' }], ['path', { d: 'm15 15 6 6' }], ['path', { d: 'M4 4l5 5' }],
    ],
  },
  repeat: {
    shapes: [
      ['path', { d: 'm17 2 4 4-4 4' }], ['path', { d: 'M3 11v-1a4 4 0 0 1 4-4h14' }],
      ['path', { d: 'm7 22-4-4 4-4' }], ['path', { d: 'M21 13v1a4 4 0 0 1-4 4H3' }],
    ],
  },
  repeatOne: {
    shapes: [
      ['path', { d: 'm17 2 4 4-4 4' }], ['path', { d: 'M3 11v-1a4 4 0 0 1 4-4h14' }],
      ['path', { d: 'm7 22-4-4 4-4' }], ['path', { d: 'M21 13v1a4 4 0 0 1-4 4H3' }],
      ['path', { d: 'M11 10h1v4' }],
    ],
  },
  close: { shapes: [['path', { d: 'M6 6l12 12M18 6 6 18' }]] },
  more: { filled: true, shapes: [['circle', { cx: 12, cy: 5, r: 1.8 }], ['circle', { cx: 12, cy: 12, r: 1.8 }], ['circle', { cx: 12, cy: 19, r: 1.8 }]] },
  list: { shapes: [['path', { d: 'M8 6h13M8 12h13M8 18h13' }], ['path', { d: 'M3 6h.01M3 12h.01M3 18h.01' }]] },
  grid: {
    shapes: [
      ['rect', { x: 3, y: 3, width: 7, height: 7, rx: 1 }],
      ['rect', { x: 14, y: 3, width: 7, height: 7, rx: 1 }],
      ['rect', { x: 3, y: 14, width: 7, height: 7, rx: 1 }],
      ['rect', { x: 14, y: 14, width: 7, height: 7, rx: 1 }],
    ],
  },
  volume: { shapes: [['path', { d: 'M11 5 6 9H3v6h3l5 4z' }], ['path', { d: 'M15.5 8.5a5 5 0 0 1 0 7' }], ['path', { d: 'M18.5 5.5a9 9 0 0 1 0 13' }]] },
  volumeMuted: { shapes: [['path', { d: 'M11 5 6 9H3v6h3l5 4z' }], ['path', { d: 'm16 9 6 6M22 9l-6 6' }]] },
  plus: { shapes: [['path', { d: 'M12 5v14M5 12h14' }]] },
  arrowUp: { shapes: [['path', { d: 'M12 19V5' }], ['path', { d: 'm5 12 7-7 7 7' }]] },
  arrowDown: { shapes: [['path', { d: 'M12 5v14' }], ['path', { d: 'm19 12-7 7-7-7' }]] },
  trash: { shapes: [['path', { d: 'M3 6h18' }], ['path', { d: 'M8 6V4h8v2' }], ['path', { d: 'M6 6l1 14h10l1-14' }]] },
  edit: { shapes: [['path', { d: 'M4 20h4L19 9l-4-4L4 16z' }], ['path', { d: 'm13.5 6.5 4 4' }]] },
  heart: { shapes: [['path', { d: 'M12 20s-7-4.4-9-9a4.8 4.8 0 0 1 9-3 4.8 4.8 0 0 1 9 3c-2 4.6-9 9-9 9z' }]] },
  heartFilled: { filled: true, shapes: [['path', { d: 'M12 20s-7-4.4-9-9a4.8 4.8 0 0 1 9-3 4.8 4.8 0 0 1 9 3c-2 4.6-9 9-9 9z' }]] },
  sync: { shapes: [['path', { d: 'M21 12a9 9 0 0 1-15.5 6.2L3 16' }], ['path', { d: 'M3 21v-5h5' }], ['path', { d: 'M3 12a9 9 0 0 1 15.5-6.2L21 8' }], ['path', { d: 'M21 3v5h-5' }]] },
  chevronDown: { shapes: [['path', { d: 'm6 9 6 6 6-6' }]] },
  // PWA only (not in the desktop's copy): the playlist screen's back button.
  back: { shapes: [['path', { d: 'm15 6-6 6 6 6' }]] },
  check: { shapes: [['path', { d: 'm5 12 5 5 9-10' }]] },
  // A clock with a turning arrow: Playsesh (your listening history).
  history: { shapes: [['path', { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' }], ['path', { d: 'M3 3v5h5' }], ['path', { d: 'M12 7v5l3 2' }]] },
  retry: { shapes: [['path', { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' }], ['path', { d: 'M3 3v5h5' }]] },
};

/**
 * Returns an <svg> element for the named icon. Icons are decorative
 * (aria-hidden); the button around them carries the label.
 */
export function createIcon(name, size = 18) {
  const definition = ICONS[name];
  if (definition === undefined) {
    throw new Error(`Unknown icon "${name}"`);
  }

  const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if (definition.filled === true) {
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('stroke', 'none');
  } else {
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
  }

  for (const [shapeName, attributes] of definition.shapes) {
    const shape = document.createElementNS(SVG_NAMESPACE, shapeName);
    for (const [attributeName, value] of Object.entries(attributes)) {
      shape.setAttribute(attributeName, String(value));
    }
    svg.append(shape);
  }
  return svg;
}
