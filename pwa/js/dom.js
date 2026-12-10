// Copy of desktop/src/renderer/js/dom.js (the PWA is deployed on its own, so it
// cannot import from the desktop folder).
// Small helpers for building the UI with plain DOM calls.
//
// Rule for the whole renderer: text from the outside world (video titles, artist
// names, error messages) is only ever set with textContent, never innerHTML, so it
// can never be interpreted as markup.

/**
 * Creates an element.
 * @param {string} tagName
 * @param {object} [options]
 * @param {string} [options.className]
 * @param {string} [options.text]        set with textContent
 * @param {object} [options.attributes]  name -> value (skipped when null/undefined)
 * @param {Function} [options.onClick]
 * @param {Array<Node|string|null>} [children]  null entries are skipped
 */
export function createElement(tagName, options = {}, children = []) {
  const element = document.createElement(tagName);

  if (options.className !== undefined) {
    element.className = options.className;
  }
  if (options.text !== undefined) {
    element.textContent = options.text;
  }
  if (options.attributes !== undefined) {
    for (const [name, value] of Object.entries(options.attributes)) {
      if (value === null || value === undefined) {
        continue;
      }
      element.setAttribute(name, String(value));
    }
  }
  if (options.onClick !== undefined) {
    element.addEventListener('click', options.onClick);
  }

  for (const child of children) {
    if (child === null || child === undefined) {
      continue;
    }
    element.append(child);
  }
  return element;
}

/** A <button type="button">. */
export function createButton({ className = 'button', text, label, onClick, attributes = {} }, children = []) {
  return createElement(
    'button',
    {
      className,
      text,
      onClick,
      attributes: { type: 'button', 'aria-label': label, title: label, ...attributes },
    },
    children,
  );
}
