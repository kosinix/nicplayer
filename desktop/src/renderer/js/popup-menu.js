// The menu for a song: under its ⋮ button, or at the pointer on a right-click.
// One menu is open at a time; it closes on a click outside, on Escape, on
// scroll or when an item is chosen. ↑/↓, Home and End move between its items.

import { createElement } from './dom.js';
import { createIcon } from './icons.js';

let closeOpenMenu = null;

/**
 * Opens a menu under (or above, if there is no room) the anchor button.
 * items: [{ label, icon?, danger?, onSelect }] or the string 'separator'.
 * options.point: { x, y } in window coordinates: open there instead (right-click).
 * options.returnFocusTo: the element that gets focus back on Escape
 *   (default: the anchor).
 */
export function openPopupMenu(anchorElement, items, options = {}) {
  let returnFocusTo = anchorElement;
  if (options.returnFocusTo !== undefined) {
    returnFocusTo = options.returnFocusTo;
  }

  if (closeOpenMenu !== null) {
    closeOpenMenu();
  }

  const menu = createElement('div', { className: 'popup-menu', attributes: { role: 'menu' } });
  for (const item of items) {
    if (item === 'separator') {
      menu.append(createElement('div', { className: 'popup-menu-separator', attributes: { role: 'separator' } }));
      continue;
    }
    let className = 'popup-menu-item';
    if (item.danger === true) {
      className = 'popup-menu-item danger';
    }
    const iconElement = item.icon === undefined ? null : createIcon(item.icon, 16);
    const button = createElement(
      'button',
      { className, attributes: { type: 'button', role: 'menuitem' } },
      [iconElement, createElement('span', { text: item.label })],
    );
    button.addEventListener('click', () => {
      close();
      item.onSelect();
    });
    menu.append(button);
  }

  document.body.append(menu);
  if (options.point !== undefined) {
    positionMenuAtPoint(menu, options.point);
  } else {
    positionMenu(menu, anchorElement);
  }

  function handlePointerDown(event) {
    const clickedInsideMenu = menu.contains(event.target);
    if (!clickedInsideMenu) {
      close();
    }
  }
  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      close();
      returnFocusTo.focus();
      return;
    }
    moveFocusWithArrowKeys(menu, event);
  }

  function close() {
    menu.remove();
    document.removeEventListener('pointerdown', handlePointerDown, true);
    document.removeEventListener('keydown', handleKeyDown, true);
    window.removeEventListener('resize', close);
    document.removeEventListener('scroll', close, true);
    closeOpenMenu = null;
  }

  // Registered after this click finishes, so the click that opened the menu
  // does not immediately close it.
  setTimeout(() => {
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', close);
    document.addEventListener('scroll', close, true);
  }, 0);

  closeOpenMenu = close;
  const firstItem = menu.querySelector('button');
  if (firstItem !== null) {
    firstItem.focus();
  }
}

/** ↑/↓ move to the previous/next item (wrapping around), Home/End to the first/last. */
function moveFocusWithArrowKeys(menu, event) {
  const menuItems = [...menu.querySelectorAll('button')];
  if (menuItems.length === 0) {
    return;
  }
  const lastIndex = menuItems.length - 1;
  const currentIndex = menuItems.indexOf(document.activeElement);

  let targetIndex = null;
  if (event.key === 'ArrowDown') {
    if (currentIndex === -1 || currentIndex === lastIndex) {
      targetIndex = 0;
    } else {
      targetIndex = currentIndex + 1;
    }
  } else if (event.key === 'ArrowUp') {
    if (currentIndex <= 0) {
      targetIndex = lastIndex;
    } else {
      targetIndex = currentIndex - 1;
    }
  } else if (event.key === 'Home') {
    targetIndex = 0;
  } else if (event.key === 'End') {
    targetIndex = lastIndex;
  }

  if (targetIndex === null) {
    return;
  }
  // Keep the key from also scrolling the page or moving the list behind the menu.
  event.preventDefault();
  event.stopPropagation();
  menuItems[targetIndex].focus();
}

/** The menu's top-left corner at the point, flipped left/up when it would leave the window. */
function positionMenuAtPoint(menu, point) {
  const menuBox = menu.getBoundingClientRect();
  const margin = 8;

  let top = point.y;
  const fitsBelow = top + menuBox.height <= window.innerHeight - margin;
  if (!fitsBelow) {
    top = point.y - menuBox.height;
  }
  top = Math.max(margin, top);

  let left = point.x;
  const fitsRight = left + menuBox.width <= window.innerWidth - margin;
  if (!fitsRight) {
    left = point.x - menuBox.width;
  }
  left = Math.max(margin, left);

  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;
}

function positionMenu(menu, anchorElement) {
  const anchorBox = anchorElement.getBoundingClientRect();
  const menuBox = menu.getBoundingClientRect();
  const margin = 8;

  let top = anchorBox.bottom + 4;
  const fitsBelow = top + menuBox.height <= window.innerHeight - margin;
  if (!fitsBelow) {
    top = anchorBox.top - menuBox.height - 4;
  }
  top = Math.max(margin, top);

  // Right-align with the button, but stay on screen.
  let left = anchorBox.right - menuBox.width;
  left = Math.max(margin, Math.min(left, window.innerWidth - menuBox.width - margin));

  menu.style.top = `${top}px`;
  menu.style.left = `${left}px`;
}
