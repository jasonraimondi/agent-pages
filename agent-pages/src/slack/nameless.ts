import type { Judged } from './judge.ts';

/** The most text of one conversation that the model gets. */
const MAX_TEXT = 20_000;

const letterOf = (i: number): string =>
  (i < 26 ? '' : letterOf(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

/**
 * An address that Slack left without its markup. It is in small letters, unless it has a scheme, and ends at a letter that is not
 * plain, because words that are lost can hold the request. Each part has a limit, so that a long text cannot keep the server busy.
 */
const BARE_ADDRESS = new RegExp(
  [
    String.raw`(?<![A-Za-z\d])(?:[A-Za-z][A-Za-z\d+.-]{0,20}:\/\/|[Ww]{3}\.)[!-~]*`,
    String.raw`(?<![A-Za-z\d])(?:[a-z\d][a-z\d-]{0,62}(?:\.[a-z\d-]{1,63}){0,8}\.[a-z]{2,24}|localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?(?:\/|\?[\w.-]+=)[!-~]*`,
    String.raw`[\w.+-]{1,64}@[A-Za-z\d-]{1,63}(?:\.[A-Za-z\d-]{1,63}){1,8}`,
  ].join('|'),
  'g',
);
/** An address without what Slack adds to it or takes from it in a label. */
const plainAddress = (text: string) =>
  text.replace(/^(?:https?:\/\/|mailto:)/, '').replace(/\/$/, '');
const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' };

/** Gives the messages of a conversation as the model may see them, or null when they are too long to judge. */
export function forModel(
  messages: { user: string; text: string }[],
  me: string,
): Judged['messages'] | null {
  const letters = new Map([[me, 'ME']]);
  let next = 0;
  const nameless = (user: string) => {
    const known = letters.get(user);
    if (known) return known;
    let letter = letterOf(next++);
    // The 343rd letter would be the name of the user.
    if (letter === 'ME') letter = letterOf(next++);
    letters.set(user, letter);
    return letter;
  };
  const inMarkup = (whole: string, inner: string) => {
    const [, target, label = ''] = inner.match(/^([^|]*)\|?(.*)$/s)!;
    if (/^@[A-Z0-9]+$/.test(target)) return `@${nameless(target.slice(1))}`;
    if (/^#[A-Z0-9]+$/.test(target)) return '#channel';
    if (/^!(here|channel|everyone)$/.test(target)) return `@${target.slice(1)}`;
    if (target.startsWith('!subteam')) return '@group';
    // The plain text of an app can have these signs around its own words.
    if (!/^(?:!|[a-z][a-z\d+.-]*:)/i.test(target)) return whole;
    // `BARE_ADDRESS` takes an address out of the words of a label.
    if (label && plainAddress(label) !== plainAddress(target)) return label;
    return target.startsWith('!date') ? '(date)' : '(link)';
  };
  const withoutIds = (text: string) =>
    text
      .replace(/<([^<>]*)>/g, inMarkup)
      .replace(/&(?:amp|lt|gt);/g, (entity) => ENTITIES[entity])
      .replace(BARE_ADDRESS, '(link)')
      // Not `\b`, because the `_` of cursive text counts as a letter there.
      .replace(
        /(?<![A-Za-z0-9])[UWCDGTSFBAE][A-Z0-9]{8,}(?![A-Za-z0-9])/g,
        (id) => letters.get(id) ?? (/\d/.test(id) ? '(id)' : id),
      );
  const shown = messages.map(({ user, text }) => ({
    from: nameless(user),
    text: withoutIds(text) || '(a message without text)',
  }));
  const kept: Judged['messages'] = [];
  let length = 0;
  for (const message of shown.toReversed()) {
    length += message.text.length;
    if (length > MAX_TEXT) return kept.some(({ from }) => from === 'ME') ? kept : null;
    kept.unshift(message);
  }
  return kept;
}
