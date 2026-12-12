// The right-click menu for text boxes (search, the YouTube link, tag fields,
// dialogs...): Cut, Copy, Paste and Select all. Electron shows no menu there by
// default. Right-clicks the page handles itself (songs open their own menu with
// preventDefault) never reach this.
// No Electron import here, so tests/text-context-menu.test.js can check the
// items; main.js turns the template into a menu with Menu.buildFromTemplate.

/**
 * @param {object} params  the 'context-menu' event's params (isEditable, editFlags)
 * @returns {Array|null}   the menu template, or null when the click was not in a text box
 */
export function buildTextContextMenuTemplate(params) {
  if (!params.isEditable) {
    return null;
  }
  const editFlags = params.editFlags;
  // Each item is greyed out when it cannot act right now, e.g. Copy with
  // nothing selected or Paste with an empty clipboard.
  const template = [
    { role: 'cut', label: 'Cut', enabled: editFlags.canCut },
    { role: 'copy', label: 'Copy', enabled: editFlags.canCopy },
    { role: 'paste', label: 'Paste', enabled: editFlags.canPaste },
    { type: 'separator' },
    { role: 'selectAll', label: 'Select all', enabled: editFlags.canSelectAll },
  ];
  return template;
}
