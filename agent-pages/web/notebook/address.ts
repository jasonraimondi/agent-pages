/** What the hash names: a note, a folder when the path ends in "/", and a heading in the note. */
export type Place = { path: string; heading: string };

export const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Null for the list alone, and nothing for a hash that is not of this page, as the link to the main content. */
export function placeOf(hash: string): Place | null | undefined {
  if (hash === '' || hash === '#') return null;
  const [, path, heading = ''] = /^#\/([^?]*)(?:\?(.*))?$/.exec(hash) ?? [];
  if (path === undefined) return undefined;
  return path ? { path: decoded(path), heading: decoded(heading) } : null;
}

export const hashOf = (path: string, heading = '') =>
  `#/${path.split('/').map(encodeURIComponent).join('/')}${heading && `?${encodeURIComponent(heading)}`}`;

/** The same for a heading and for the ways in which a link writes it. */
export const headingKey = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
