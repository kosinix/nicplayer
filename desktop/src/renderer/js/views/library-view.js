// The Library screen: every song, as a grid or a list, with search and sorting.
// Playing a song plays the songs shown (search applied) from that song on.

import { createButton, createElement } from '../dom.js';
import { createIcon } from '../icons.js';
import { createTrackCard, createTrackRow, updateTrackRowPlayback } from '../track-components.js';

const LAYOUT_STORAGE_KEY = 'nicplayer.libraryLayout';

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
  // The list row that Tab lands on (its "#" button): the last row that had focus.
  let activeTrackId = null;

  // --- Toolbar --------------------------------------------------------------

  const countText = createElement('span', { className: 'muted' });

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

  // --- Results --------------------------------------------------------------

  const results = createElement('div');
  const emptyState = createElement('div', { className: 'empty-state' });

  const element = createElement('div', { className: 'view' }, [
    createElement('div', { className: 'view-header' }, [createElement('h1', { text: 'Library' }), countText]),
    toolbar,
    emptyState,
    results,
  ]);

  function getVisibleTracks() {
    const searchText = searchInput.value.trim().toLocaleLowerCase();
    const searchWords = searchText.split(/\s+/).filter((word) => word !== '');
    const matchingTracks = library.tracks.filter((track) => matchesSearch(track, searchWords));
    return sortTracks(matchingTracks, sortBy);
  }

  function render() {
    const visibleTracks = getVisibleTracks();
    const totalCount = library.tracks.length;

    if (totalCount === 1) {
      countText.textContent = '1 song';
    } else {
      countText.textContent = `${totalCount} songs`;
    }

    gridButton.setAttribute('aria-pressed', String(layout === 'grid'));
    listButton.setAttribute('aria-pressed', String(layout === 'list'));

    if (library.loadError !== null) {
      emptyState.textContent = `Could not load the library: ${library.loadError}`;
      emptyState.hidden = false;
      results.replaceChildren();
      return;
    }
    if (totalCount === 0) {
      emptyState.textContent = 'Your library is empty. Songs you download appear here.';
      emptyState.hidden = false;
      results.replaceChildren();
      return;
    }
    if (visibleTracks.length === 0) {
      emptyState.textContent = `No songs match "${searchInput.value.trim()}".`;
      emptyState.hidden = false;
      results.replaceChildren();
      return;
    }
    emptyState.hidden = true;

    function playFrom(index) {
      player.playList(visibleTracks, index);
    }

    if (layout === 'grid') {
      const cards = visibleTracks.map((track, index) => createTrackCard(context, track, { onPlay: () => playFrom(index) }));
      const grid = createElement('div', { className: 'track-grid' }, cards);
      results.replaceChildren(grid);
    } else {
      const header = createElement('div', { className: 'track-list-header', attributes: { 'aria-hidden': 'true' } }, [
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
        return createTrackRow(context, track, { onPlay: () => playFrom(index), number: rowNumber });
      });
      const list = createElement('div', { className: 'track-list' }, [header, ...rows]);
      results.replaceChildren(list);
      setUpListKeyboard(list, rows);
    }
    markCurrentTrack();
  }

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

  searchInput.addEventListener('input', render);
  sortSelect.addEventListener('change', () => {
    sortBy = sortSelect.value;
    render();
  });
  library.addEventListener('change', render);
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
