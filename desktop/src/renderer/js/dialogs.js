// Modal dialogs built on the native <dialog> element (focus trapping and Escape
// handling come for free). Each function returns a Promise with the user's answer.

import { createButton, createElement } from './dom.js';

/**
 * Shows a dialog and resolves with what `onSubmit` returns, or null when cancelled.
 * buildBody(form, closeWith) adds the dialog's content to the form; a button in
 * the body can call closeWith(answer) to close the dialog with that answer.
 * onSubmit() runs on the primary button / Enter; return undefined to keep the
 * dialog open (e.g. after showing a validation message).
 */
function showDialog({ title, buildBody, submitLabel, submitClassName = 'button button-primary', onSubmit }) {
  return new Promise((resolve) => {
    const dialog = createElement('dialog', { className: 'app-dialog' });
    const form = createElement('form', { className: 'dialog-form', attributes: { method: 'dialog' } });
    form.append(createElement('h2', { text: title }));

    let answer = null;
    function closeWith(value) {
      answer = value;
      dialog.close();
    }
    buildBody(form, closeWith);

    const cancelButton = createButton({ text: 'Cancel', onClick: () => dialog.close() });
    const buttons = createElement('div', { className: 'dialog-buttons' }, [cancelButton]);
    if (submitLabel !== undefined) {
      const submitButton = createElement('button', {
        className: submitClassName,
        text: submitLabel,
        attributes: { type: 'submit' },
      });
      buttons.append(submitButton);
    }
    form.append(buttons);

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const result = onSubmit();
      if (result === undefined) {
        return;
      }
      answer = result;
      dialog.close();
    });

    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(answer);
    });

    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  });
}

function createTextField(labelText, initialValue) {
  const input = createElement('input', {
    className: 'text-input',
    attributes: { type: 'text', spellcheck: 'false' },
  });
  input.value = initialValue;
  const label = createElement('label', { className: 'field' }, [labelText, input]);
  return { label, input };
}

/** Asks "Are you sure?". Resolves true or false. */
export async function confirmAction({ title, message, confirmLabel, danger = false }) {
  let submitClassName = 'button button-primary';
  if (danger) {
    submitClassName = 'button button-danger';
  }
  const answer = await showDialog({
    title,
    submitLabel: confirmLabel,
    submitClassName,
    buildBody(form) {
      form.append(createElement('p', { text: message }));
    },
    onSubmit: () => true,
  });
  return answer === true;
}

/** Asks for one line of text. Resolves the trimmed text, or null when cancelled. */
export function askForText({ title, label, initialValue = '', submitLabel }) {
  let input = null;
  let message = null;
  return showDialog({
    title,
    submitLabel,
    buildBody(form) {
      const field = createTextField(label, initialValue);
      input = field.input;
      message = createElement('div', { className: 'message error' });
      form.append(field.label, message);
      setTimeout(() => {
        input.focus();
        input.select();
      }, 0);
    },
    onSubmit() {
      const value = input.value.trim();
      if (value === '') {
        message.textContent = `${label} cannot be empty.`;
        return undefined;
      }
      return value;
    },
  });
}

/** Edit Title and Artist. Resolves { title, artist } or null when cancelled. */
export function editTitleAndArtist(track) {
  let titleInput = null;
  let artistInput = null;
  let message = null;
  return showDialog({
    title: 'Edit title and artist',
    submitLabel: 'Save',
    buildBody(form) {
      const titleField = createTextField('Title', track.title);
      const artistField = createTextField('Artist', track.artist);
      titleInput = titleField.input;
      artistInput = artistField.input;
      message = createElement('div', { className: 'message error' });
      const note = createElement('p', {
        text: 'The new names are written into the song file, so other players and your phone see them too.',
      });
      form.append(titleField.label, artistField.label, note, message);
      setTimeout(() => titleInput.focus(), 0);
    },
    onSubmit() {
      const title = titleInput.value.trim();
      if (title === '') {
        message.textContent = 'Title cannot be empty.';
        return undefined;
      }
      return { title, artist: artistInput.value.trim() };
    },
  });
}

/**
 * Lets the user pick a playlist, or create a new one.
 * Resolves { playlistId } / { newPlaylistName } / null when cancelled.
 */
export async function choosePlaylist(playlists, songName) {
  const choice = await showDialog({
    title: 'Add to playlist',
    buildBody(form, closeWith) {
      form.append(createElement('p', { text: songName }));
      const list = createElement('div', { className: 'dialog-choice-list' });

      const newPlaylistButton = createButton({
        className: 'dialog-choice',
        text: '+ New playlist…',
        onClick: () => closeWith({ createNew: true }),
      });
      list.append(newPlaylistButton);

      for (const playlist of playlists) {
        let countText = `${playlist.trackCount} songs`;
        if (playlist.trackCount === 1) {
          countText = '1 song';
        }
        const choiceButton = createButton(
          { className: 'dialog-choice', onClick: () => closeWith({ playlistId: playlist.id }) },
          [createElement('span', { text: playlist.name }), createElement('span', { className: 'muted', text: countText })],
        );
        list.append(choiceButton);
      }
      form.append(list);
    },
    // There is no submit button; Enter does nothing.
    onSubmit: () => undefined,
  });

  if (choice === null) {
    return null;
  }
  if (choice.createNew === true) {
    const name = await askForText({ title: 'New playlist', label: 'Name', submitLabel: 'Create' });
    if (name === null) {
      return null;
    }
    return { newPlaylistName: name };
  }
  return { playlistId: choice.playlistId };
}
