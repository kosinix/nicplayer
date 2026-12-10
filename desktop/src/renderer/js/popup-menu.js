// The ⋮ menu shown next to songs. One menu is open at a time; it closes on a
// click outside, on Escape, on scroll or when an item is chosen.

import { createElement } from './dom.js';
import { createIcon } from './icons.js';

let closeOpenMenu = null;

/**
 * Opens a menu under (or above, if there is no room) the anchor button.
 * items: [{ label, icon?, danger?, onSelect }] or the string 'separator'.
 */
export function openPopupMenu(anchorElement, items) {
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
  positionMenu(menu, anchorElement);

  function handlePointerDown(event) {
    const clickedInsideMenu = menu.contains(event.target);
    if (!clickedInsideMenu) {
      close();
    }
  }
  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      close();
      anchorElement.focus();
    }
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
