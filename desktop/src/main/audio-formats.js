// The audio formats a download can be saved as. Chosen in Settings; M4A is the
// default because YouTube's best audio is usually already AAC in an M4A
// container, so it is saved as-is with no second encode. MP3 re-encodes it.

export const DEFAULT_AUDIO_FORMAT = 'm4a';

export const AUDIO_FORMATS = {
  m4a: {
    key: 'm4a',
    label: 'M4A',
    extension: '.m4a',
    contentType: 'audio/mp4',
    // Prefer the M4A stream so yt-dlp only has to copy it.
    ytDlpFormat: 'bestaudio[ext=m4a]/bestaudio',
    // ffmpeg muxer used when rewriting tags (the ".partial" name hides the type).
    ffmpegMuxer: 'mp4',
  },
  mp3: {
    key: 'mp3',
    label: 'MP3',
    extension: '.mp3',
    contentType: 'audio/mpeg',
    ytDlpFormat: 'bestaudio',
    ffmpegMuxer: 'mp3',
  },
};

/** True when value is one of the keys of AUDIO_FORMATS ('m4a', 'mp3'). */
export function isAudioFormatKey(value) {
  if (typeof value !== 'string') {
    return false;
  }
  return Object.hasOwn(AUDIO_FORMATS, value);
}

/**
 * The format of a file in the library, from its extension, or null when the
 * extension is not one we save.
 */
export function findAudioFormatByFilePath(filePath) {
  const lowerCasePath = String(filePath).toLowerCase();
  for (const format of Object.values(AUDIO_FORMATS)) {
    if (lowerCasePath.endsWith(format.extension)) {
      return format;
    }
  }
  return null;
}
