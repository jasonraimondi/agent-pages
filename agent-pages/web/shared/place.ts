import { viewer, followHistory } from './dialog.ts';
// Safari on a phone shows no control as pressed on a page that does not listen for touches.
globalThis.document?.addEventListener('touchstart', () => {}, { passive: true });

/** Respects prefers-reduced-motion for programmatic scrolling. */
export const scrollBehavior = () =>
  globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';

/**
 * What is in the middle of the page. The viewer covers it, so while that is open it is the link that opened it, or the
 * card there once an update took that link away.
 */
export function seenNow() {
  if (!viewer) return document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  return viewer.opener.isConnected ? viewer.opener : cardInMiddle();
}

/** Whether the browser keeps the place by itself. Chrome stops doing so for a page that the viewer keeps from scrolling. */
export const hasAnchoring = () => !viewer && CSS.supports('overflow-anchor', 'auto');

/** Keeps what the user looks at in place while `change` alters the page above it. Most browsers do so by themselves. */
export function holdStill(change: () => void) {
  const seen = seenNow();
  const top = seen?.getBoundingClientRect().top;
  change();
  if (seen?.isConnected && !hasAnchoring())
    scrollBy(0, seen.getBoundingClientRect().top - (top ?? 0));
}

const LEAST_SEEN_PX = 48;

/** The items or questions on the screen or beyond it, without those in a folded round. */
const cards = () =>
  [...document.querySelectorAll<HTMLElement>('main :is(.item, .question)')].filter(
    (card) => card.getClientRects().length > 0,
  );
const cardKey = (card: HTMLElement) => card.dataset.answer ?? card.id;

/** Whether enough of a card is below the bars at the top for the user to see it. */
function isInSight(card: HTMLElement) {
  const edge =
    parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) +
    parseFloat(getComputedStyle(card).scrollMarginTop);
  return card.getBoundingClientRect().bottom >= edge + LEAST_SEEN_PX;
}

const cardInMiddle = () =>
  cards().findLast((card) => card.getBoundingClientRect().top <= innerHeight / 2);

/**
 * Where the user is: at the card in the middle of the screen, or below the last one before it. The top of the first
 * stays in place, and the bottom of the second, because it can fold above what the user reads.
 */
function placeNow() {
  const middle = innerHeight / 2;
  const card = cardInMiddle();
  if (!card) return { hash: location.hash, scrollY };
  const box = card.getBoundingClientRect();
  const edge: 'top' | 'bottom' = box.bottom < middle ? 'bottom' : 'top';
  return {
    hash: location.hash,
    scrollY,
    key: cardKey(card),
    edge,
    y: box[edge],
    wasInSight: isInSight(card),
  };
}

function goToPlace(place: ReturnType<typeof placeNow>) {
  const card = cards().find((c) => cardKey(c) === place.key);
  if (!card || !place.edge) return scrollTo({ top: place.scrollY, behavior: 'instant' });
  scrollBy({ top: card.getBoundingClientRect()[place.edge] - place.y, behavior: 'instant' });
  // One that folded since can now end above the screen.
  if (place.edge === 'top' && place.wasInSight && !isInSight(card))
    card.scrollIntoView({ behavior: 'instant' });
}

/** Keeps the card in the middle of the screen in place while `change` folds cards, which the browser does not do by itself. */
export function holdCard(change: () => void) {
  const place = placeNow();
  change();
  if (place.key) goToPlace(place);
}

const SCROLL_REST_MS = 150;

/**
 * Notes in each entry of the history where the user is, so that Back and a reload return him there. A link makes a new
 * entry, which has no place. Returns a function that a page calls once what the address names is drawn, and that tells
 * whether it went to a place.
 */
export function rememberPlace() {
  history.scrollRestoration = 'manual';
  let place: ReturnType<typeof placeNow> | undefined = history.state?.place;
  followHistory();
  let isDrawn = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function note() {
    clearTimeout(timer);
    if (!isDrawn) return;
    try {
      history.replaceState({ ...history.state, place: placeNow() }, '');
    } catch {
      // Safari refuses too many of these in a short time.
    }
  }
  addEventListener(
    'scroll',
    () => {
      const { hash } = location;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (location.hash === hash) note();
      }, SCROLL_REST_MS);
    },
    { passive: true },
  );
  addEventListener('click', note, { capture: true });
  // On `pagehide` it is too late: Chrome drops what a page writes there while it reloads.
  addEventListener('beforeunload', note);
  addEventListener('hashchange', () => {
    clearTimeout(timer);
    place = history.state?.place;
    isDrawn = false;
  });
  return () => {
    isDrawn = true;
    // What the address named can be gone since, and then the page shows something else.
    if (place?.hash !== location.hash) return false;
    if (place.key && !cards().some((card) => cardKey(card) === place?.key)) return false;
    goToPlace(place);
    return true;
  };
}
