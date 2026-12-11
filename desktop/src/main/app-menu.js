// The window's top menu: Electron's standard File, Edit, View and Window menus,
// then "Check for updates" (opens Settings and checks GitHub for a new version),
// and "About" at the end, which opens a small "About nicplayer" box.
// No Electron import here, so tests/app-menu.test.js can check the layout;
// main.js turns the template into a menu with Menu.buildFromTemplate.

export const ABOUT_LINES = ['Nico Amarilla - December 2026', 'Good luck, have fun!'];

/**
 * @param {object} options
 * @param {() => void} options.onCheckForUpdates  shows Settings and checks for an app update
 * @param {() => void} options.onAbout            opens the About box
 */
export function buildAppMenuTemplate({ onCheckForUpdates, onAbout }) {
  const template = [
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    // Top-level items with no submenu: one click does the job.
    { label: 'Check for updates', click: onCheckForUpdates },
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
