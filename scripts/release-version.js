// Version rules for "npm run release" (scripts/release.js). Plain functions with no
// git or file access, so tests/scripts/release-version.test.js can check every case.
//
// Versions are X.Y.Z (three whole numbers). Tags are the version with a "v" in front.

const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;

/** "1.2.3" -> { major: 1, minor: 2, patch: 3 }, or null when the text is not X.Y.Z. */
export function parseVersion(versionText) {
  const match = VERSION_PATTERN.exec(versionText);
  if (match === null) {
    return null;
  }
  const parsedVersion = {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
  return parsedVersion;
}

function formatVersion(parsedVersion) {
  const versionText = `${parsedVersion.major}.${parsedVersion.minor}.${parsedVersion.patch}`;
  return versionText;
}

/** Negative when a < b, 0 when equal, positive when a > b. Both must be X.Y.Z. */
export function compareVersions(versionA, versionB) {
  const parsedA = parseVersion(versionA);
  const parsedB = parseVersion(versionB);
  if (parsedA.major !== parsedB.major) {
    return parsedA.major - parsedB.major;
  }
  if (parsedA.minor !== parsedB.minor) {
    return parsedA.minor - parsedB.minor;
  }
  return parsedA.patch - parsedB.patch;
}

/** "patch" | "minor" | "major" applied to an X.Y.Z version. */
export function bumpVersion(currentVersion, bumpKind) {
  const parsed = parseVersion(currentVersion);
  if (bumpKind === 'patch') {
    const bumped = { major: parsed.major, minor: parsed.minor, patch: parsed.patch + 1 };
    return formatVersion(bumped);
  }
  if (bumpKind === 'minor') {
    const bumped = { major: parsed.major, minor: parsed.minor + 1, patch: 0 };
    return formatVersion(bumped);
  }
  if (bumpKind === 'major') {
    const bumped = { major: parsed.major + 1, minor: 0, patch: 0 };
    return formatVersion(bumped);
  }
  throw new Error(`Unknown bump kind "${bumpKind}". Use patch, minor or major.`);
}

/** The versions behind tags like v1.2.3, ignoring any other tags. */
export function versionsFromTags(tagNames) {
  const versions = [];
  for (const tagName of tagNames) {
    if (!tagName.startsWith('v')) {
      continue;
    }
    const versionText = tagName.slice(1);
    const parsed = parseVersion(versionText);
    if (parsed === null) {
      continue;
    }
    versions.push(versionText);
  }
  return versions;
}

/** The highest version among the tags, or null when there is none. */
export function latestTaggedVersion(tagNames) {
  const versions = versionsFromTags(tagNames);
  let latestVersion = null;
  for (const version of versions) {
    if (latestVersion === null) {
      latestVersion = version;
      continue;
    }
    if (compareVersions(version, latestVersion) > 0) {
      latestVersion = version;
    }
  }
  return latestVersion;
}

/**
 * Picks the version to release.
 *   requested: undefined (detect), "patch", "minor", "major", or an exact "X.Y.Z".
 *   currentVersion: desktop/package.json's version.
 *   tagNames: every git tag.
 * Returns { ok: true, version } or { ok: false, error } with a message for the person.
 */
export function chooseReleaseVersion(requested, currentVersion, tagNames) {
  const currentParsed = parseVersion(currentVersion);
  if (currentParsed === null) {
    return {
      ok: false,
      error: `desktop/package.json has version "${currentVersion}", which is not in X.Y.Z form. Fix it by hand first.`,
    };
  }

  const taggedVersions = versionsFromTags(tagNames);
  const currentIsTagged = taggedVersions.includes(currentVersion);

  let chosenVersion;
  if (requested === undefined) {
    // Detect: the current version if it was never released, otherwise the next patch.
    if (currentIsTagged) {
      chosenVersion = bumpVersion(currentVersion, 'patch');
    } else {
      chosenVersion = currentVersion;
    }
  } else if (requested === 'patch' || requested === 'minor' || requested === 'major') {
    chosenVersion = bumpVersion(currentVersion, requested);
  } else {
    const requestedParsed = parseVersion(requested);
    if (requestedParsed === null) {
      return {
        ok: false,
        error: `"${requested}" is not a version. Give X.Y.Z (for example 0.2.0, without a "v"), or patch, minor or major.`,
      };
    }
    chosenVersion = requested;
  }

  if (taggedVersions.includes(chosenVersion)) {
    return {
      ok: false,
      error: `Version ${chosenVersion} was already released: the tag v${chosenVersion} exists.`,
    };
  }

  const latestVersion = latestTaggedVersion(tagNames);
  if (latestVersion !== null) {
    const isHigherThanLatest = compareVersions(chosenVersion, latestVersion) > 0;
    if (!isHigherThanLatest) {
      return {
        ok: false,
        error: `Version ${chosenVersion} is not higher than the latest release, ${latestVersion}.`,
      };
    }
  }

  return { ok: true, version: chosenVersion };
}
