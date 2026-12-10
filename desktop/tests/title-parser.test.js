import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanUploaderName,
  stripNoiseSuffixes,
  suggestTitleAndArtist,
} from '../src/main/ytdlp/title-parser.js';

test('strips common noise labels in () and []', () => {
  assert.equal(stripNoiseSuffixes('Get Lucky (Official Audio)'), 'Get Lucky');
  assert.equal(stripNoiseSuffixes('Get Lucky (Official Music Video)'), 'Get Lucky');
  assert.equal(stripNoiseSuffixes('Get Lucky [Lyrics]'), 'Get Lucky');
  assert.equal(stripNoiseSuffixes('Get Lucky (Lyric Video) [HD]'), 'Get Lucky');
  assert.equal(stripNoiseSuffixes('Get Lucky (Official Visualizer)'), 'Get Lucky');
});

test('keeps meaningful bracketed text', () => {
  assert.equal(stripNoiseSuffixes('Song (Remastered 2011)'), 'Song (Remastered 2011)');
  assert.equal(stripNoiseSuffixes('Song (feat. Someone)'), 'Song (feat. Someone)');
  assert.equal(stripNoiseSuffixes('Song (Live at Wembley)'), 'Song (Live at Wembley)');
});

test('splits "Artist - Title"', () => {
  const suggestion = suggestTitleAndArtist('Daft Punk - Get Lucky (Official Audio)', 'Daft Punk');
  assert.deepEqual(suggestion, { title: 'Get Lucky', artist: 'Daft Punk' });
});

test('splits on en dash and em dash too', () => {
  assert.deepEqual(suggestTitleAndArtist('Artist – Song', 'x'), { title: 'Song', artist: 'Artist' });
  assert.deepEqual(suggestTitleAndArtist('Artist — Song', 'x'), { title: 'Song', artist: 'Artist' });
});

test('splits only at the first separator', () => {
  const suggestion = suggestTitleAndArtist('Artist - Song - Acoustic', 'x');
  assert.deepEqual(suggestion, { title: 'Song - Acoustic', artist: 'Artist' });
});

test('does not split hyphenated words', () => {
  const suggestion = suggestTitleAndArtist('Jay-Z Greatest', 'JayZVEVO');
  assert.deepEqual(suggestion, { title: 'Jay-Z Greatest', artist: 'JayZ' });
});

test('falls back to the cleaned channel name when there is no separator', () => {
  const suggestion = suggestTitleAndArtist('Me at the zoo', 'jawed');
  assert.deepEqual(suggestion, { title: 'Me at the zoo', artist: 'jawed' });
});

test('respects splitArtistTitle = false', () => {
  const suggestion = suggestTitleAndArtist('Daft Punk - Get Lucky', 'Daft Punk - Topic', false);
  assert.deepEqual(suggestion, { title: 'Daft Punk - Get Lucky', artist: 'Daft Punk' });
});

test('cleans "- Topic" and "VEVO" channel names', () => {
  assert.equal(cleanUploaderName('Daft Punk - Topic'), 'Daft Punk');
  assert.equal(cleanUploaderName('DaftPunkVEVO'), 'DaftPunk');
  assert.equal(cleanUploaderName(undefined), '');
});
