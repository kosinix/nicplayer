// The right-click menu for text boxes: Cut, Copy, Paste, Select all, each
// greyed out when it cannot act; no menu outside text boxes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTextContextMenuTemplate } from '../src/main/text-context-menu.js';

const ALL_ALLOWED = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true };

test('a right-click in a text box gives Cut, Copy, Paste, a separator and Select all', () => {
  const template = buildTextContextMenuTemplate({ isEditable: true, editFlags: ALL_ALLOWED });
  const names = template.map((item) => item.role ?? item.type);
  assert.deepEqual(names, ['cut', 'copy', 'paste', 'separator', 'selectAll']);
  const labels = template.filter((item) => item.label !== undefined).map((item) => item.label);
  assert.deepEqual(labels, ['Cut', 'Copy', 'Paste', 'Select all']);
});

test('items that cannot act are greyed out (nothing selected, empty clipboard)', () => {
  const editFlags = { canCut: false, canCopy: false, canPaste: false, canSelectAll: true };
  const template = buildTextContextMenuTemplate({ isEditable: true, editFlags });
  const enabledByRole = Object.fromEntries(
    template.filter((item) => item.role !== undefined).map((item) => [item.role, item.enabled]),
  );
  assert.deepEqual(enabledByRole, { cut: false, copy: false, paste: false, selectAll: true });
});

test('no menu outside text boxes', () => {
  const template = buildTextContextMenuTemplate({ isEditable: false, editFlags: ALL_ALLOWED });
  assert.equal(template, null);
});
