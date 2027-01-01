import { isRecord } from './view-data.ts';

export type Mode = 'auto' | 'plan' | 'build' | 'brainstorm' | 'research';
export const NEW_MODES = ['plan', 'build', 'brainstorm', 'research'] satisfies [Mode, ...Mode[]];
export const CARD_MODES: readonly Mode[] = ['auto', ...NEW_MODES];
export const modesFor = (card: string) => (card ? CARD_MODES : NEW_MODES);
export const isMode = (mode: unknown): mode is Mode => CARD_MODES.some((choice) => choice === mode);

type Sent = {
  key: string;
  thread?: string;
  repository: string;
  card?: string;
  mode: Mode;
  text: string;
};
export type Draft = {
  repository: string;
  card: string;
  cardName?: string;
  mode: Mode;
  text: string;
  sent?: Sent;
  error?: string;
  late?: string;
  isSending?: boolean;
  retry?: ReturnType<typeof setTimeout>;
};

const STORE = 'slack-start:';

function isSent(x: unknown): x is Sent {
  return (
    isRecord(x) &&
    typeof x.key === 'string' &&
    typeof x.repository === 'string' &&
    (x.thread === undefined || typeof x.thread === 'string') &&
    (x.card === undefined || typeof x.card === 'string') &&
    isMode(x.mode) &&
    typeof x.text === 'string'
  );
}

function isDraft(x: unknown): x is Draft {
  return (
    isRecord(x) &&
    typeof x.repository === 'string' &&
    typeof x.card === 'string' &&
    (x.cardName === undefined || typeof x.cardName === 'string') &&
    isMode(x.mode) &&
    typeof x.text === 'string' &&
    (x.sent === undefined || isSent(x.sent))
  );
}

export function readDrafts() {
  const drafts = new Map<string, Draft>();
  try {
    for (const name of Object.keys(localStorage).filter((name) => name.startsWith(STORE))) {
      const saved: unknown = JSON.parse(localStorage.getItem(name) ?? 'null');
      if (isDraft(saved)) {
        const { repository, card, cardName, mode, text, sent } = saved;
        drafts.set(name.slice(STORE.length), { repository, card, cardName, mode, text, sent });
      }
    }
  } catch {}
  return drafts;
}

// What was typed or not yet sent outlives the tab. A browser that stores nothing still has it until then.
export function keep(id: string, draft?: Draft) {
  const { repository, card, cardName, mode, text, sent } = draft ?? {};
  try {
    if (text?.trim() || sent)
      localStorage.setItem(
        STORE + id,
        JSON.stringify({ repository, card, cardName, mode, text, sent }),
      );
    else localStorage.removeItem(STORE + id);
  } catch {}
}
