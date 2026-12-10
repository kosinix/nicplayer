// Suggests a song Title and Artist from a YouTube video title.
// Example: "Daft Punk - Get Lucky (Official Audio)" -> artist "Daft Punk", title "Get Lucky".
// The user can always edit both suggestions before downloading.

// Text inside (...) or [...] is removed when it matches one of these whole phrases.
// We only strip "noise" labels; meaningful ones like "(Remastered 2011)" or
// "(feat. X)" are kept.
const NOISE_LABEL_PATTERNS = [
  /^official$/i,
  /^(official\s+)?(music\s+)?video$/i,
  /^(official\s+)?audio$/i,
  /^(official\s+)?lyrics?(\s+video)?$/i,
  /^(official\s+)?visuali[sz]er$/i,
  /^(official\s+)?mv$/i,
  /^(official\s+)?m\/v$/i,
  /^(hd|hq|4k)$/i,
  /^audio\s+only$/i,
];

// " - ", " – " (en dash) and " — " (em dash) all separate artist from title.
const ARTIST_TITLE_SEPARATOR = /\s+[-–—]\s+/;

function isNoiseLabel(labelText) {
  const trimmedLabel = labelText.trim();
  for (const pattern of NOISE_LABEL_PATTERNS) {
    if (pattern.test(trimmedLabel)) {
      return true;
    }
  }
  return false;
}

/** Removes bracketed noise like "(Official Video)" or "[Lyrics]" and tidies spaces. */
export function stripNoiseSuffixes(videoTitle) {
  const bracketedGroup = /\s*[([]([^()[\]]*)[)\]]/g;
  const withoutNoise = videoTitle.replace(bracketedGroup, (fullMatch, labelText) => {
    if (isNoiseLabel(labelText)) {
      return '';
    }
    return fullMatch;
  });
  const collapsedSpaces = withoutNoise.replace(/\s{2,}/g, ' ');
  return collapsedSpaces.trim();
}

/** "Artist - Topic" and "ArtistVEVO" channel names become just "Artist". */
export function cleanUploaderName(uploader) {
  if (typeof uploader !== 'string') {
    return '';
  }
  let cleanedName = uploader.trim();
  cleanedName = cleanedName.replace(/\s+-\s+Topic$/i, '');
  cleanedName = cleanedName.replace(/VEVO$/, '');
  return cleanedName.trim();
}

/**
 * Returns { title, artist } suggestions.
 * When splitArtistTitle is false, or the title has no "Artist - Title" shape,
 * the artist falls back to the (cleaned) channel name.
 */
export function suggestTitleAndArtist(videoTitle, uploader, splitArtistTitle = true) {
  const cleanedTitle = stripNoiseSuffixes(videoTitle ?? '');
  const fallbackArtist = cleanUploaderName(uploader);

  if (!splitArtistTitle) {
    return { title: cleanedTitle, artist: fallbackArtist };
  }

  const separatorMatch = cleanedTitle.match(ARTIST_TITLE_SEPARATOR);
  if (separatorMatch === null) {
    return { title: cleanedTitle, artist: fallbackArtist };
  }

  // Split at the FIRST separator only: "A - B - C" -> artist "A", title "B - C".
  const separatorStart = separatorMatch.index;
  const separatorEnd = separatorStart + separatorMatch[0].length;
  const artistPart = cleanedTitle.slice(0, separatorStart).trim();
  const titlePart = cleanedTitle.slice(separatorEnd).trim();

  if (artistPart === '' || titlePart === '') {
    return { title: cleanedTitle, artist: fallbackArtist };
  }
  return { title: titlePart, artist: artistPart };
}
