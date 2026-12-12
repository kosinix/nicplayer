// The Library screen: every song, as a grid or a list, with search and sorting.
// Playing a song plays the songs shown (search applied) from that song on.
//
// Redrawing reuses the card or row of each song (kept by track id) and only
// builds a new one when the song itself changed (title, artist, file...). Focus
// that was in the list comes back after a redraw: to the same song, or to the
// next one when the song was deleted.

import { createButton, createElement } from '../dom.js';
import { createIcon } from '../icons.js';
import { createTrackCard, createTrackRow, setTrackRowNumber, updateTrackRowPlayback } from '../track-components.js';

const LAYOUT_STORAGE_KEY = 'nicplayer.libraryLayout';

// Search waits this long after the last key before redrawing.
const SEARCH_DELAY_MS = 80;

const SORT_OPTIONS = [
  { value: 'added', label: 'Recently added' },
  { value: 'title', label: 'Title' },
  { value: 'artist', label: 'Artist' },
];

function compareText(first, second) {
  return first.localeCompare(second, undefined, { sensitivity: 'base' });
}

function sortTracks(tracks, sortBy) {
  // The library arrives newest first, which is the "Recently added" order.
  if (sortBy === 'added') {
    return [...tracks];
  }
  if (sortBy === 'title') {
    return [...tracks].sort((first, second) => compareText(first.title, second.title));
  }
  return [...tracks].sort((first, second) => {
    const byArtist = compareText(first.artist, second.artist);
    if (byArtist !== 0) {
      return byArtist;
    }
    return compareText(first.title, second.title);
  });
}

// How many rows Page Up / Page Down move in the list.
const PAGE_ROW_COUNT = 10;

/**
 * Where ↑/↓/Home/End/Page Up/Page Down move from currentIndex, or null for any
 * other key. Stops at the first and last row (no wrapping).
 */
function findTargetRowIndex(key, currentIndex, rowCount) {
  const lastIndex = rowCount - 1;
  if (key === 'ArrowDown') {
    return Math.min(currentIndex + 1, lastIndex);
  }
  if (key === 'ArrowUp') {
    return Math.max(currentIndex - 1, 0);
  }
  if (key === 'PageDown') {
    return Math.min(currentIndex + PAGE_ROW_COUNT, lastIndex);
  }
  if (key === 'PageUp') {
    return Math.max(currentIndex - PAGE_ROW_COUNT, 0);
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return lastIndex;
  }
  return null;
}

/** Everything a card or row shows: when it changes, the element is built again. */
function describeTrackForCache(track) {
  return [track.title, track.artist, track.sha256, track.artPath, track.durationSec, track.addedAt].join('\u0000');
}

function getSearchWords(searchText) {
  const lowerCaseText = searchText.trim().toLocaleLowerCase();
  return lowerCaseText.split(/\s+/).filter((word) => word !== '');
}

/** "340 songs", "1 song", or "12 of 340 songs" while a search is active. */
function describeCount(visibleCount, totalCount, isSearching) {
  let totalText = `${totalCount} songs`;
  if (totalCount === 1) {
    totalText = '1 song';
  }
  if (!isSearching) {
    return totalText;
  }
  return `${visibleCount} of ${totalText}`;
}

/** The button that stands for a card or row when focus comes back to it. */
function findPrimaryButton(trackElement) {
  return trackElement.querySelector('.track-number-button, .track-card-art-button');
}

function matchesSearch(track, searchWords) {
  const searchableText = `${track.title} ${track.artist}`.toLocaleLowerCase();
  return searchWords.every((word) => searchableText.includes(word));
}

export function createLibraryView(context) {
  const { player, library } = context;

  let layout = localStorage.getItem(LAYOUT_STORAGE_KEY);
  if (layout !== 'grid' && layout !== 'list') {
    layout = 'grid';
  }
  let sortBy = 'added';
  // The song that last had focus in the list or grid, and its position then.
  // In the list, Tab lands on this row's "#" button.
  let activeTrackId = null;
  let activeIndex = 0;
  // True while focus belongs to the list or grid, including while one of its
  // menus or dialogs (Edit, Delete) is open. A redraw then puts focus back.
  let focusBelongsToResults = false;
  // The songs shown right now, in order; playing a song uses this list.
  let visibleTracks = [];
  let searchTimer = null;

  // Cards and rows by track id: { signature, element }.
  const cardCache = new Map();
  const rowCache = new Map();

  // --- Toolbar --------------------------------------------------------------

  // Read out by screen readers when it changes, e.g. "12 of 340 songs".
  const countText = createElement('span', { className: 'muted', attributes: { 'aria-live': 'polite' } });

  const searchInput = createElement('input', {
    attributes: { type: 'search', placeholder: 'Search by title or artist', 'aria-label': 'Search the library' },
  });
  const searchBox = createElement('div', { className: 'search-box' }, [createIcon('search', 16), searchInput]);

  const sortSelect = createElement('select', { className: 'select-input', attributes: { 'aria-label': 'Sort by' } });
  for (const option of SORT_OPTIONS) {
    sortSelect.append(createElement('option', { text: option.label, attributes: { value: option.value } }));
  }

  const gridButton = createButton({ className: 'icon-button', label: 'Show as grid', onClick: () => setLayout('grid') }, [createIcon('grid', 18)]);
  const listButton = createButton({ className: 'icon-button', label: 'Show as list', onClick: () => setLayout('list') }, [createIcon('list', 18)]);
  const layoutSwitch = createElement('div', { className: 'segmented', attributes: { role: 'group', 'aria-label': 'Layout' } }, [gridButton, listButton]);

  const toolbar = createElement('div', { className: 'library-toolbar' }, [searchBox, sortSelect, layoutSwitch]);
  const header = createElement('div', { className: 'view-header' }, [createElement('h1', { text: 'Library' }), countText]);
  // The title, count, search and layout controls stay at the top while the songs scroll.
  const stickyTop = createElement('div', { className: 'library-sticky-top' }, [header, toolbar]);

  // --- Results --------------------------------------------------------------

  const results = createElement('div');
  const emptyState = createElement('div', { className: 'empty-state' });

  const element = createElement('div', { className: 'view' }, [stickyTop, emptyState, results]);

  function getVisibleTracks() {
    const searchWords = getSearchWords(searchInput.value);
    const matchingTracks = library.tracks.filter((track) => matchesSearch(track, searchWords));
    return sortTracks(matchingTracks, sortBy);
  }

  /** Plays the songs shown, starting at this one (its position may have changed since it was drawn). */
  function playFromTrack(trackId) {
    const index = visibleTracks.findIndex((track) => track.id === trackId);
    if (index === -1) {
      return;
    }
    player.playList(visibleTracks, index);
  }

  /** The cached card or row for the track, or a new one when there is none or the song changed. */
  function getTrackElement(cache, track, buildElement) {
    const signature = describeTrackForCache(track);
    const cached = cache.get(track.id);
    if (cached !== undefined && cached.signature === signature) {
      return cached.element;
    }
    const newElement = buildElement();
    cache.set(track.id, { signature, element: newElement });
    return newElement;
  }

  /** Drops cached cards and rows of songs that are no longer in the library. */
  function forgetRemovedTracks() {
    const libraryIds = new Set(library.tracks.map((track) => track.id));
    for (const cache of [cardCache, rowCache]) {
      for (const trackId of cache.keys()) {
        if (!libraryIds.has(trackId)) {
          cache.delete(trackId);
        }
      }
    }
  }

  function showEmptyState(message, buttonText, onButtonClick) {
    const button = createButton({ text: buttonText, onClick: onButtonClick });
    emptyState.replaceChildren(createElement('p', { className: 'empty-state-message', text: message }), button);
    emptyState.hidden = false;
    results.replaceChildren();
  }

  function clearSearch() {
    window.clearTimeout(searchTimer);
    searchInput.value = '';
    render();
    searchInput.focus();
  }

  function render() {
    window.clearTimeout(searchTimer);
    // Read focus now, before the old cards/rows leave the page (focus events
    // alone are not enough: Chromium delays them while the window is in the background).
    const focusedBeforeRender = document.activeElement;
    if (results.contains(focusedBeforeRender)) {
      focusBelongsToResults = true;
      rememberActiveTrack(focusedBeforeRender);
    }
    visibleTracks = getVisibleTracks();
    const totalCount = library.tracks.length;
    const isSearching = getSearchWords(searchInput.value).length > 0;
    countText.textContent = describeCount(visibleTracks.length, totalCount, isSearching);

    gridButton.setAttribute('aria-pressed', String(layout === 'grid'));
    listButton.setAttribute('aria-pressed', String(layout === 'list'));

    if (library.loadError !== null) {
      showEmptyState(`Could not load the library: ${library.loadError}`, 'Try again', () => library.reload());
      return;
    }
    if (totalCount === 0) {
      showEmptyState('Your library is empty. Songs you download appear here.', 'Download a song', () => context.navigate('download'));
      return;
    }
    if (visibleTracks.length === 0) {
      showEmptyState(`No songs match "${searchInput.value.trim()}".`, 'Clear search', clearSearch);
      return;
    }
    emptyState.hidden = true;

    if (layout === 'grid') {
      const cards = visibleTracks.map((track) => {
        return getTrackElement(cardCache, track, () => {
          return createTrackCard(context, track, { onPlay: () => playFromTrack(track.id) });
        });
      });
      const grid = createElement('div', { className: 'track-grid' }, cards);
      results.replaceChildren(grid);
    } else {
      const columnHeadings = createElement('div', { className: 'track-list-header', attributes: { 'aria-hidden': 'true' } }, [
        createElement('span', { className: 'track-list-number-heading', text: '#' }),
        createElement('span'),
        createElement('span', { text: 'Title' }),
        createElement('span', { text: 'Artist' }),
        createElement('span', { text: 'Time' }),
        createElement('span', { text: 'Added' }),
        createElement('span'),
      ]);
      const rows = visibleTracks.map((track, index) => {
        const rowNumber = index + 1;
        const row = getTrackElement(rowCache, track, () => {
          return createTrackRow(context, track, { onPlay: () => playFromTrack(track.id), number: rowNumber });
        });
        setTrackRowNumber(row, rowNumber);
        return row;
      });
      const list = createElement('div', { className: 'track-list' }, [columnHeadings, ...rows]);
      results.replaceChildren(list);
      setUpListKeyboard(list, rows);
    }
    markCurrentTrack();
    restoreFocus();
  }

  /**
   * After a redraw, puts focus back on the song that had it, or on the song now
   * at its old position (the next one, after a delete). Only when focus belonged
   * to the results and is not somewhere else now (the search box, a dialog...).
   */
  function restoreFocus() {
    if (!focusBelongsToResults) {
      return;
    }
    const focusedElement = document.activeElement;
    const focusIsLost = focusedElement === null || focusedElement === document.body;
    const focusIsInResults = results.contains(focusedElement);
    if (!focusIsLost && !focusIsInResults) {
      return;
    }

    const trackElements = [...results.querySelectorAll('[data-track-id]')];
    if (trackElements.length === 0) {
      return;
    }
    let target = trackElements.find((trackElement) => trackElement.getAttribute('data-track-id') === activeTrackId);
    if (target === undefined) {
      const sameIndex = Math.min(activeIndex, trackElements.length - 1);
      target = trackElements[sameIndex];
    }
    if (focusIsInResults && target.contains(focusedElement)) {
      return;
    }
    findPrimaryButton(target).focus();
  }

  /** Remembers the song (and its position) of a focused element inside the results. */
  function rememberActiveTrack(focusedElement) {
    const trackElement = focusedElement.closest('[data-track-id]');
    if (trackElement === null) {
      return;
    }
    activeTrackId = trackElement.getAttribute('data-track-id');
    const trackElements = [...results.querySelectorAll('[data-track-id]')];
    activeIndex = trackElements.indexOf(trackElement);
  }

  // Remember which song has focus, and whether focus belongs to the results.
  results.addEventListener('focusin', (event) => {
    rememberActiveTrack(event.target);
  });

  function belongsToResults(target) {
    if (results.contains(target)) {
      return true;
    }
    // Menus and dialogs opened from a song keep focus "with" the results.
    const isInMenuOrDialog = target.closest('.popup-menu, dialog') !== null;
    return isInMenuOrDialog;
  }

  document.addEventListener('focusin', (event) => {
    if (results.contains(event.target)) {
      focusBelongsToResults = true;
      return;
    }
    if (!belongsToResults(event.target)) {
      focusBelongsToResults = false;
    }
  });
  // A click on an empty part of the window moves focus nowhere; it still means
  // the person has left the list.
  document.addEventListener('pointerdown', (event) => {
    if (!belongsToResults(event.target)) {
      focusBelongsToResults = false;
    }
  });

  /**
   * One tab stop for the whole list (a "roving" tabindex): only the active row's
   * "#" button is in the Tab order; ⋮ buttons are reached with → or Shift+F10.
   * ↑/↓, Page Up/Down, Home and End move focus between rows.
   */
  function setUpListKeyboard(list, rows) {
    let activeRow = rows[0];
    for (const row of rows) {
      if (row.getAttribute('data-track-id') === activeTrackId) {
        activeRow = row;
      }
      for (const button of row.querySelectorAll('button')) {
        button.tabIndex = -1;
      }
    }
    activeRow.querySelector('.track-number-button').tabIndex = 0;

    function makeActive(row) {
      if (row === activeRow) {
        return;
      }
      activeRow.querySelector('.track-number-button').tabIndex = -1;
      row.querySelector('.track-number-button').tabIndex = 0;
      activeRow = row;
      activeTrackId = row.getAttribute('data-track-id');
      activeIndex = rows.indexOf(row);
    }

    // Focus that arrives by mouse or by the menu's Escape also moves the tab stop.
    list.addEventListener('focusin', (event) => {
      const focusedRow = event.target.closest('.track-row');
      if (focusedRow === null) {
        return;
      }
      makeActive(focusedRow);
    });

    list.addEventListener('keydown', (event) => {
      const currentRow = event.target.closest('.track-row');
      if (currentRow === null) {
        return;
      }
      const currentIndex = rows.indexOf(currentRow);
      const targetIndex = findTargetRowIndex(event.key, currentIndex, rows.length);
      if (targetIndex === null) {
        return;
      }
      // The key would otherwise scroll the page as well.
      event.preventDefault();
      const targetRow = rows[targetIndex];
      // Move the tab stop here too, not only in focusin: Chromium delays focus
      // events while the window is in the background.
      makeActive(targetRow);
      targetRow.querySelector('.track-number-button').focus();
    });
  }

  function setLayout(newLayout) {
    layout = newLayout;
    localStorage.setItem(LAYOUT_STORAGE_KEY, newLayout);
    render();
  }

  function markCurrentTrack() {
    const currentTrack = player.currentTrack;
    let currentId = null;
    if (currentTrack !== null) {
      currentId = currentTrack.id;
    }
    updateTrackRowPlayback(results, currentId, player.isPlaying);
  }

  searchInput.addEventListener('input', () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(render, SEARCH_DELAY_MS);
  });
  // Escape empties the search (and is left alone when it is already empty).
  searchInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') {
      return;
    }
    if (searchInput.value === '') {
      return;
    }
    event.preventDefault();
    clearSearch();
  });
  // Ctrl+F jumps to the search box while the Library is on screen.
  document.addEventListener('keydown', (event) => {
    const isFindShortcut = event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f';
    if (!isFindShortcut) {
      return;
    }
    if (element.hidden) {
      return;
    }
    const dialogIsOpen = document.querySelector('dialog[open]') !== null;
    if (dialogIsOpen) {
      return;
    }
    event.preventDefault();
    searchInput.focus();
    searchInput.select();
  });
  sortSelect.addEventListener('change', () => {
    sortBy = sortSelect.value;
    render();
  });
  library.addEventListener('change', () => {
    forgetRemovedTracks();
    render();
  });
  player.addEventListener('trackchange', markCurrentTrack);
  // Play/pause changes which icon the playing row shows on hover.
  player.addEventListener('statechange', markCurrentTrack);

  render();

  return {
    element,
    title: 'Library',
    onShow() {
      searchInput.focus();
    },
  };
}
