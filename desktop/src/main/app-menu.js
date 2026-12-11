// The window's top menu: Electron's standard File, Edit, View and Window menus,
// plus "About" at the end, which opens a small "About nicplayer" box.
// No Electron import here, so tests/app-menu.test.js can check the layout;
// main.js turns the template into a menu with Menu.buildFromTemplate.

export const ABOUT_LINES = ['Nico Amarilla - December 2026', 'Good luck, have fun!'];

/**
 * @param {object} options
 * @param {() => void} options.onAbout  opens the About box
 */
export function buildAppMenuTemplate({ onAbout }) {
  const template = [
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    // A top-level item with no submenu: clicking "About" opens the box at once.
    { label: 'About', click: onAbout },
  ];
  return template;
}

/** The options for dialog.showMessageBox. */
export function buildAboutBoxOptions(appVersion) {
  const options = {
    type: 'info',
    title: 'About nicplayer',
    message: `nicplayer ${appVersion}`,
    detail: ABOUT_LINES.join('\n'),
    buttons: ['OK'],
    noLink: true,
  };
  return options;
}
